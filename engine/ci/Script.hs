{-# LANGUAGE GADTs #-}
{-# LANGUAGE OverloadedStrings #-}
{-# LANGUAGE RankNTypes #-}

-- Logical observations first, then the engine's physical requests.
module Main (main) where

import Agentic
import Agentic.Engine
import Agentic.Script (Live (..), interpretProgram)
import Control.Exception (try)
import Control.Monad.Trans.Except (ExceptT, runExceptT, throwE)
import Control.Monad.Trans.State.Strict (State, runState, state)
import Data.Aeson ((.=), object)
import qualified Data.Aeson as A
import qualified Data.Aeson.KeyMap as KM
import Data.IORef

check :: String -> Bool -> IO ()
check label ok = unless ok (fail label)

old :: Workflow Text
old = ask (text (model "default") "isolated")

logical :: IO ()
logical = do
  let world = World (\q -> case qCode q of
        CText -> qPrompt q
        _ -> error "unexpected code")
      ordinary :: Workflow a -> State [Text] a
      ordinary p = state (\h -> (run world p, h ++ [qPrompt q | Event q _ <- trace world p]))
      respond :: Live scope a -> State [Text] a
      respond (Send msg) = state (\h -> (jsonText (length h), h ++ [msg]))
      respond _ = error "unexpected live request"
      observe p = runState (interpretProgram p ordinary respond) []
      interrupt :: Live scope a -> ExceptT Text (State [Text]) a
      interrupt q@(Send "stop") = lift (respond q) >> throwE "interrupted"
      interrupt q = lift (respond q)
      sequenceOfActions = interpretProgram (send "first" >> send "stop" >> send "unreachable")
        (lift . ordinary) interrupt
      local = modify (+ (1 :: Int)) >> lift (send "next")
  check "observe_bind on interruption"
    (runState (runExceptT sequenceOfActions) [] == (Left "interrupted", ["first", "stop"]))
  check "lift_run and state_bind" (observe (runStateT local 3) == (("0", 4), ["next"]))
  check "repeated_live" (observe ((,) <$> send "q" <*> send "q") == (("0", "1"), ["q", "q"]))
  let both = old >> old
  check "embed_bind" (observe (embed both) == observe (embed old >> embed old))
  check "observe_embed" (observe (embed both) == ("isolated", ["isolated", "isolated"]))

physical :: IO ()
physical = do
  sent <- newIORef []
  replies <- newIORef []
  let host = Host (\v -> modifyIORef' sent (v :)) (atomicModifyIORef' replies (\xs -> case xs of
        [] -> ([], Nothing)
        x : rest -> (rest, Just x)))
      field k (A.Object o) = KM.lookup k o
      field _ _ = Nothing
      reply :: Int -> Value -> Value
      reply i v = object ["id" .= i, "value" .= v]
      consult i = object ["id" .= (i :: Int), "text" .= ("answer" :: Text)]
  writeIORef replies [consult 1, reply 3 (A.String "first"), reply 4 (A.String "second"), consult 5]
  pair <- runProgram host $ do
    _ <- embed old >> embed old
    a <- send "q"
    b <- send "q"
    _ <- embed old
    pure (a, b)
  requests <- filter ((== Just (A.String "ask")) . field "event") . reverse <$> readIORef sent
  check "physical sharing only within an ordinary segment" (map (field "id") requests == map (Just . A.Number) [1,3,4,5])
  check "no formatting on live requests" (all ((== Nothing) . field "send") (take 2 (drop 1 requests)))
  check "different answers" (pair == ("first", "second"))
  writeIORef replies [reply 1 (A.Bool False), reply 2 (A.Number 1), reply 3 (A.toJSON [0,2 :: Int]), reply 4 (A.String "a\nb")]
  forms <- runProgram host $ (,,,) <$> ask (yesNo "ok?") <*> ask (choose "one" ["a","b"])
    <*> ask (chooseMany "several" ["a","b","c"]) <*> ask (longForm "body")
  check "typed forms" (forms == (False, "b", ["a","c"], "a\nb"))
  forM_ [reply 9 (A.Number 0), reply 1 (A.Number 1), reply 1 A.Null, object ["id" .= (1 :: Int), "error" .= ("cancel" :: Text)]] $ \bad -> do
    writeIORef sent []
    writeIORef replies [bad]
    result <- try (runProgram host (ask (choose "one" ["a"]) >> send "must not run"))
    case result of
      Left (Failure _) -> pure ()
      Right _ -> fail "invalid reply accepted"
    check "no retry or continuation after interruption" . (== 1) . length =<< readIORef sent

main :: IO ()
main = logical >> physical
