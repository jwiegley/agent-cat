{-# LANGUAGE GADTs #-}
{-# LANGUAGE OverloadedStrings #-}

-- Focused checks for the authoring equations. No host or provider is used.
module Main (main) where

import Agentic
import qualified Data.Aeson as A
import Data.Aeson ((.:), (.=))
import Data.Aeson.Types (parseMaybe)
import qualified Data.ByteString.Lazy as BL
import Data.Functor.Const (Const (..))
import qualified Data.Text.Encoding as TE

check :: String -> Bool -> IO ()
check label ok = unless ok (fail label)

-- A text question receives its own words, so order and escaping are visible.
sheet :: Question a -> a
sheet q = case qCode q of
  CText -> qPrompt q
  _ -> error "unexpected answer code in text fixture"

namedBatches :: IO ()
namedBatches = do
  let qs = [("b", text (model "one") "B"), ("a", text (model "two") "</a>"), ("a", text (model "three") "A")]
      world = World sheet
  forM_ [[], take 1 qs, qs, reverse qs] $ \ms -> do
    let batch = askNamed ms
        old = zip (map fst ms) <$> askAll (traverse (one . snd) ms)
        keys p = [key q | Event q _ <- trace world p]
        oldBlocks = askAll (mconcat <$> traverse (\(n, q) -> block n <$> one q) ms)
    check "labelled answers and trace" (run world batch == run world old && keys batch == keys old)
    check "one ordered batch" $ case batch of
      Ask group _ -> getConst (runAsks (\q -> Const [key q]) group) == map (key . snd) ms
      _ -> False
    check "ordered escaped blocks" (run world (panelText ms) == run world oldBlocks)

recordFields :: IO ()
recordFields = do
  let fs = (,,) <$> textListField "commonGround" <*> textField "answer" <*> textListField "disagreements"
      oldSchema = SObject [("commonGround", SArray SString), ("answer", SString), ("disagreements", SArray SString)]
      oldRead :: Value -> Maybe ([Text], Text, [Text])
      oldRead = parseMaybe (A.withObject "judgment" (\o -> (,,) <$> o .: "commonGround" <*> o .: "answer" <*> o .: "disagreements"))
      obj c a d = ["commonGround" .= c, "answer" .= a, "disagreements" .= d]
      txt = A.String "summary"
      list = A.toJSON (["first", "second"] :: [Text])
      empty = A.toJSON ([] :: [Text])
      valid = obj list txt empty
      extra = A.object (("extra" .= True) : valid)
      who = model "judge"
      q = structured oldSchema who "judge this"
  check "same ordered judge schema" (schemaOf fs == oldSchema)
  check "projection is not the wire decoder" (project fs extra == oldRead (A.object valid) && not (conforms oldSchema extra))
  forM_ [A.object valid, extra, A.Null, empty, A.object [], A.object (drop 1 valid),
         A.object (obj txt txt list), A.object (obj list empty list), A.object (obj list txt (A.toJSON [False])),
         A.object (obj empty txt empty), A.object (obj list (A.String " ") empty)] $ \v -> do
    let world = World (\asked -> case qCode asked of
          CJson _ -> v
          _ -> error "unexpected answer code in record fixture")
        w = askRecord fs who "judge this"
    check "same judge projection" (project fs v == oldRead v && run world w == oldRead v)
    check "one unchanged judge question" ([key asked | Event asked _ <- trace world w] == [key q])

refusalPolicies :: IO ()
refusalPolicies = do
  let objection = objecting ["revise"]
      cases = [(policy, 2, [approve], Settled []) | policy <- both]
           ++ [(policy, 0, [objection], Unsettled []) | policy <- both]
           ++ [(policy, 2, [objection, approve], Settled [objection]) | policy <- both]
           ++ [(policy, 2, replicate 3 objection, Unsettled [objection, objection]) | policy <- both]
           ++ [(AmendOnRefusal, 0, [Declined], Unsettled []),
               (AmendOnRefusal, 2, [Declined, approve], Settled [Declined]),
               (AbandonOnRefusal, 0, [Declined], Abandoned []),
               (AbandonOnRefusal, 1, [objection, Declined], Abandoned [objection])]
      both = [AmendOnRefusal, AbandonOnRefusal]
      review vs = ask (verdict (redraw (model "critic") (length vs)) "review")
      amend vs v = (vs ++ [v]) <$ ask (text (model "editor") "amend")
  forM_ cases $ \(policy, budget, replies, expected) -> do
    let world = World (\q -> case qCode q of
          CVerdict -> case drop (qDraw q) replies of
            v : _ -> v
            [] -> error "extra review"
          _ -> sheet q)
        legacy = case policy of
          AmendOnRefusal -> revising
          AbandonOnRefusal -> revisingOn
        codes = concat (replicate (length (candidate expected)) ["verdict", "text"]) ++ ["verdict"]
    forM_ [reviseWith policy, legacy] $ \loop -> do
      let w = loop budget [] review amend
      check ("revision outcome and original verdict: " ++ show policy) (run world w == expected)
      check "review before every amendment and after the last" ([codeName (qCode q) | Event q _ <- trace world w] == codes)

jsonRendering :: IO ()
jsonRendering = do
  let contributions :: [(Text, Text)]
      contributions = [("p/one", "\"quoted\"\nnext"), ("q/two", "back\\slash café 住 🪁")]
  forM_ [[], take 1 contributions, contributions, reverse contributions] $ \xs ->
    check "exact JSON contribution bytes" (TE.encodeUtf8 (jsonText xs) == BL.toStrict (A.encode xs))

main :: IO ()
main = namedBatches >> recordFields >> refusalPolicies >> jsonRendering
