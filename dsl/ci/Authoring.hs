{-# LANGUAGE GADTs #-}
{-# LANGUAGE OverloadedStrings #-}

-- Focused checks for the authoring equations. No host or provider is used.
module Main (main) where

import Agentic
import qualified Data.Aeson as A
import Data.Aeson ((.:), (.=))
import Data.Aeson.Types (parseMaybe)
import Data.Functor.Const (Const (..))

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

main :: IO ()
main = namedBatches >> recordFields
