{-# LANGUAGE GADTs #-}
{-# LANGUAGE OverloadedStrings #-}

-- Focused checks for the authoring equations. No host or provider is used.
module Main (main) where

import Agentic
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

main :: IO ()
main = namedBatches
