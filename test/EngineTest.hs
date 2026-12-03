{-# LANGUAGE OverloadedStrings #-}

-- | The engine test. A scripted host answers each question by a function of
-- the event, and the test compares the result and the sequence of events.
module Main (main) where

import Agentic
import Agentic.Engine
import Control.Exception (try)
import Data.Aeson (Value (..), object, (.=))
import qualified Data.Aeson.Key as K
import qualified Data.Aeson.KeyMap as KM
import Data.IORef
import qualified Data.Text as T
import System.Exit (exitFailure)

get :: T.Text -> Value -> Value
get k (Object o) = maybe Null id (KM.lookup (K.fromText k) o)
get _ _ = Null

-- | Run a workflow against a host that answers each @ask@ event with the
-- text that the function gives. It returns the outcome and the event names.
scripted :: (Value -> T.Text) -> Workflow a -> IO (Either Failure a, [T.Text])
scripted reply p = do
  queue <- newIORef []
  seen <- newIORef []
  let emit' e = do
        let name = case get "event" e of
              String s -> s
              _ -> "?"
        modifyIORef' seen (name :)
        case name of
          "ask" -> modifyIORef' queue (++ [object ["id" .= get "id" e, "text" .= reply e]])
          _ -> pure ()
      receive' = atomicModifyIORef' queue $ \q -> case q of
        [] -> ([], Nothing)
        (r : rest) -> (rest, Just r)
  result <- try (runWith (Host emit' receive') p)
  names <- readIORef seen
  pure (result, reverse names)

expect :: String -> Bool -> IO ()
expect what ok = unless ok (putStrLn ("FAIL " ++ what) >> exitFailure)

main :: IO ()
main = do
  -- A repeated consultation is reused, and an effect empties the table.
  (r1, e1) <- scripted (const "x") $ do
    a <- ask (text (model "m") "q")
    b <- ask (text (model "m") "q")
    act (tool "t") "change"
    c <- ask (text (model "m") "q")
    pure (a <> b <> c)
  expect "reuse" (either (const False) (== "xxx") r1)
  expect "reuse events" (e1 == ["ask", "answer", "reuse", "ask", "answer", "ask", "answer"])

  -- An unreadable flag is asked once more, and then read.
  (r2, e2) <- scripted (\e -> if get "attempt" e == Number 0 then "perhaps" else "yes") (ask (flag (person "o") "go?"))
  expect "retry" (either (const False) id r2)
  expect "retry events" (e2 == ["ask", "unreadable", "ask", "answer"])

  -- A flag that stays unreadable fails the run and records no answer.
  (r3, _) <- scripted (const "perhaps") (ask (flag (person "o") "go?"))
  expect "unreadable" (either (const True) (const False) r3)

  -- A panel puts its members as one group and multiplies their verdicts.
  (r4, e4) <-
    scripted
      (\e -> if get "id" e == Number 2 then "OBJECTION: thin" else "APPROVE")
      (panel [verdict (model n) "ok?" | n <- ["a", "b", "c"]])
  expect "panel" (either (const False) (== objecting ["OBJECTION: thin"]) r4)
  expect "panel events" (take 3 e4 == ["ask", "ask", "ask"])

  -- The engine agrees with the meaning: the answer is the run in the world
  -- that the host exhibits.
  let p = revising 2 "d" (\c -> ask (verdict (model "m") c)) (\c _ -> ask (text (model "a") c))
      world = World (\q -> case qCode q of CText -> qPrompt q <> "!"; CVerdict -> decodeVerdict (if T.length (qPrompt q) > 2 then "approve" else "no"); CFlag -> True; CAck -> (); CJson _ -> Null)
  (r5, _) <- scripted (\e -> case (get "code" e, get "prompt" e) of (String "text", String t) -> t <> "!"; (_, String t) -> if T.length t > 2 then "approve" else "no"; _ -> "") p
  expect "adequacy" (either (const False) (== run world p) r5)
  putStrLn "engine: reuse, effect, retry, failure, panel and adequacy hold"
