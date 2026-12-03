{-# LANGUAGE OverloadedStrings #-}

-- | The conformance test. It replays the frozen corpus, which the Lean oracle
-- computed, against the Haskell library. A string entry pins one function of
-- the trusted base. A program entry pins the trace of one workflow in each of
-- its worlds, with the fresh bill and the memo bill.
module Main (main) where

import Agentic
import Agentic.Engine (answerJson, decode, sayAnswer)
import Control.Monad (filterM)
import Data.Aeson (Value (..), object, toJSON, (.=))
import qualified Data.Aeson as A
import qualified Data.Aeson.Key as K
import qualified Data.Aeson.KeyMap as KM
import Data.List (isPrefixOf, nub, sort)
import Data.Maybe (fromMaybe)
import qualified Data.Text as T
import qualified Data.Vector as V
import Harden (harden)
import Hello (hello)
import System.Directory (listDirectory)
import System.Exit (exitFailure)

-- | The retained programs, each written in the authoring surface.
programs :: [(String, Workflow ())]
programs =
  [ ("example-000", () <$ harden "harden the parser"),
    ("example-001", () <$ hello),
    ("semantic-000", sharing),
    ("semantic-001", loop 3 "author" "critic" "amend " " given " "apply " "gave up"),
    ("semantic-002", draws),
    ("semantic-003", carrier),
    ("semantic-004", loop 3 "author" "critic" "amend " " given " "apply " "gave up"),
    ("semantic-005", declined),
    ("semantic-006", sharing),
    ("semantic-007", threeWay),
    ("semantic-008", exhausted),
    ("battery-113", verdicts),
    ("battery-198", fenced),
    ("battery-217", commands)
  ]
  where
    sharing = do
      g <- ask (text (tool "cat") "read the file")
      act (tool "log") (g <> "||" <> g)
      act (tool "audit") ("seen: " <> g)
    loop n author critic amendWord given applyWord gaveUp = do
      d <- ask (text (model author) "draft")
      r <-
        revising n d
          (\p -> ask (verdict (model critic) ("review " <> p)))
          (\p v -> ask (text (model author) (amendWord <> p <> given <> say v)))
      case r of
        Settled final -> act (tool "apply") (applyWord <> final)
        _ -> act (tool "log") gaveUp
    draws = do
      a <- ask (text (model "m") "one")
      b <- ask (text (model "m" `redraw` 1) "one")
      act (tool "t") (a <> " " <> b)
    carrier = do
      d <- ask (text (tool "t") "w")
      ok <- ask (flag (person "o") "go?")
      when ok (act (tool "a") ("went " <> d))
    declined = do
      t <- ask (text (tool "reader") "read")
      v <- ask (verdict (model "judge") "judge")
      f <- ask (flag (person "owner") "yes or no?")
      act (tool "recorder") ("record " <> t <> " and " <> say v)
      act (tool "t") (if f then "went-yes" else "went-no")
    threeWay = do
      d <- ask (text (model "a") "draft")
      r <-
        revisingOn 2 d
          (\c -> ask (verdict (model "m") ("review " <> c)))
          (\c v -> ask (text (model "a") ("fix " <> c <> " " <> say v)))
      act (tool "log") $ case r of
        Settled _ -> "settled"
        Unsettled _ -> "unsettled"
        Abandoned _ -> "abandoned"
    exhausted = do
      d <- ask (text (model "a") "draft")
      r <-
        revising 1 d
          (\c -> ask (verdict (model "m") ("review " <> c)))
          (\c v -> ask (text (model "a") ("fix " <> c <> ": " <> say v)))
      act (tool "log") $ case r of
        Settled q -> "settled: " <> q
        other -> "yielded: " <> candidate other
    verdicts = do
      p <- panel [verdict (model m) ("check " <> n) | (m, n) <- [("alpha", "one"), ("beta", "two"), ("gamma", "three")]]
      act (tool "log") ("objections: " <> say p)
      act (tool "t") $ case tag p of
        Approved -> "went-approved"
        Objected -> "went-objected"
        Refused -> "went-noanswer"
    fenced = do
      doc <- panelText [("alpha", text (model "a") "BODY-A"), ("beta", text (model "b") "BODY-B")]
      act (tool "log") doc
    commands = do
      f <- ask (flag (command "green" "nix" ["flake", "check"]) "gate")
      _ <- ask (verdict (command "lint" "hlint" ["src"]) "lint")
      t <- ask (text (command "diff" "git" ["diff"]) "what changed")
      when f (act (tool "log") t)

field :: T.Text -> Value -> Value
field k (Object o) = fromMaybe Null (KM.lookup (K.fromText k) o)
field _ _ = Null

str :: Value -> T.Text
str (String s) = s
str _ = ""

-- | A world, from the oracle's specification of one.
worldOf :: Value -> World
worldOf spec = World answer
  where
    answer :: Question a -> a
    answer q = case qCode q of
      CText -> case field "text" spec of
        String "echo" -> p
        String "byDraw" -> "draw:" <> T.pack (show (qDraw q))
        v
          | w@(Object _) <- field "wrap" v -> str (field "pre" w) <> p <> str (field "post" w)
          | c@(Object _) <- field "const" v -> str (field "s" c)
          | otherwise -> byPrefix str (field "byPrefix" v)
      CVerdict -> case field "verdict" spec of
        v
          | c@(Object _) <- field "const" v -> lit (field "v" c)
          | otherwise -> byPrefix lit (field "byPrefix" v)
      CFlag -> case field "flag" spec of
        v
          | c@(Object _) <- field "const" v -> field "b" c == Bool True
          | c@(Object _) <- field "promptEq" v -> p == str (field "s" c)
          | otherwise -> byPrefix (== Bool True) (field "byPrefix" v)
      CAck -> ()
      CJson _ -> Null
      where
        p = qPrompt q
        byPrefix :: (Value -> b) -> Value -> b
        byPrefix f t = case [v | Array kv <- rows, [String k, v] <- [V.toList kv], k `T.isPrefixOf` p] of
          (v : _) -> f v
          [] -> f (field "default" t)
          where
            rows = case field "table" t of
              Array r -> V.toList r
              _ -> []
    lit (String "approve") = approve
    lit (String "declined") = Declined
    lit v = case field "objections" (field "object" v) of
      Array os -> objecting (map str (V.toList os))
      _ -> approve

eventJson :: Event -> Value
eventJson (Event q a) =
  object
    [ "code" .= codeName (qCode q),
      "addressee" .= case qWho q of
        Model n -> object ["model" .= object ["id" .= n]]
        Tool n -> object ["tool" .= object ["id" .= n]]
        Person n -> object ["person" .= object ["id" .= n]]
        Command n c as -> object ["toolExec" .= object ["id" .= n, "cmd" .= c, "args" .= as]],
      "scope" .= object ["model" .= scopeModel (qScope q), "mode" .= scopeMode (qScope q)],
      "prompt" .= qPrompt q,
      "draw" .= qDraw q,
      "answer" .= answerJson (qCode q) a
    ]

-- | The reply of the string layer to one request.
stringOp :: Value -> Value
stringOp r = case str (field "op" r) of
  "norm" -> result (String (norm t))
  "words" -> result (toJSON (wordsOf t))
  "decodeVerdict" -> result (answerJson CVerdict (decodeVerdict t))
  "decode" -> result (object ["answer" .= fromMaybe Null (coded (\c -> answerJson c <$> decode c t))])
  "say" -> result (maybe Null String (coded (\c -> sayAnswer c <$> decode c t)))
  "bare" -> result (String (bare t))
  "fields" -> result (toJSON (fields t))
  "headerPaths" -> result (toJSON (headerPaths t))
  "matchGlob" -> result (Bool (matchGlob (str (field "pattern" r)) t))
  "fence" -> result (String (block (str (field "name" r)) t))
  "decide" -> result (Bool (decide decider needles t))
  op -> object ["error" .= ("unknown string op " <> op)]
  where
    t = str (field "text" r)
    result v = object ["result" .= v]
    coded :: (forall a. Code a -> Maybe b) -> Maybe b
    coded k = case str (field "code" r) of
      "text" -> k CText
      "verdict" -> k CVerdict
      "flag" -> k CFlag
      "receipt" -> k CAck
      _ -> Nothing
    needles = case field "needles" r of
      Array ws -> map str (V.toList ws)
      _ -> []
    decider = case str (field "decider" r) of
      "lastNonEmptyLineIs" -> LastNonEmptyLineIs
      "containsLine" -> ContainsLine
      "anyLineStartsWith" -> AnyLineStartsWith
      _ -> AnyPathMatches

-- | Does this entry agree with the library? 'Nothing' means that it does.
check :: FilePath -> Value -> Maybe String
check file entry
  | s@(Object _) <- field "string" request =
      if stringOp s == reply then Nothing else Just ("string layer: " ++ show (stringOp s))
  | otherwise = case [p | (n, p) <- programs, n `isPrefixOf` file] of
      [p] -> case [w | w <- zip3 [0 :: Int ..] specs frozen, bad p w] of
        [] | length specs == length frozen -> Nothing
        ((i, _, _) : _) -> Just ("world " ++ show i ++ " differs")
        [] -> Just "the number of worlds differs"
      _ -> Just "no program is written for this entry"
  where
    request = field "request" entry
    reply = field "reply" entry
    list v = case v of
      Array xs -> V.toList xs
      _ -> []
    specs = list (field "worlds" request)
    frozen = list (field "worlds" reply)
    bad p (_, spec, want) =
      let events = trace (worldOf spec) p
          keys = [key q | Event q _ <- events]
       in toJSON (map eventJson events) /= field "trace" want
            || toJSON (length events) /= field "billFresh" want
            || toJSON (length (nub keys)) /= field "billMemo" want

main :: IO ()
main = do
  files <- sort . filter (\f -> ".json" `T.isSuffixOf` T.pack f) <$> listDirectory "bisim/corpus"
  failures <- flip filterM files $ \file -> do
    entry <- A.decodeFileStrict ("bisim/corpus/" ++ file)
    case maybe (Just "not JSON") (check file) entry of
      Nothing -> pure False
      Just why -> putStrLn ("FAIL " ++ file ++ ": " ++ why) >> pure True
  putStrLn ("conformance: " ++ show (length files - length failures) ++ " of " ++ show (length files) ++ " corpus entries agree")
  if null failures && length files >= length programs then pure () else exitFailure
