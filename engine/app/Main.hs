{-# LANGUAGE LambdaCase #-}
{-# LANGUAGE OverloadedStrings #-}

-- | The executable @agent-cat@: list the catalogue, or run one workflow as a
-- stream of JSON lines.
module Main (main) where

import Agentic.Engine
import Agentic.Schema (conforms, project, schemaJson, schemaOf)
import Agentic.Routing
import Catalogue
import Control.Exception (SomeException, displayException, fromException, throwIO, try)
import Data.Aeson (object, withObject, (.:), (.:?), (.=))
import qualified Data.Aeson as A
import Data.Aeson.Types (parseEither)
import qualified Data.ByteString.Lazy.Char8 as BL
import Data.List (find)
import qualified Data.Text as T
import System.Environment (getArgs)
import System.Exit (exitFailure)
import System.IO (hPutStrLn, stderr)

-- | Bind the session input before running the ordinary dialogue. The host
-- sends one routing reply on stdin, never a credential or a model object.
runEntry :: Host -> Entry -> T.Text -> IO T.Text
runEntry host entry input = case entry of
  Entry {build = workflow} -> runWith host (workflow input)
  ScriptEntry {script = workflow} -> do
    source <- readArgument host input
    runProgram host (workflow source)
    pure ""
  DocumentEntry {buildDocument = workflow} -> do
    source <- readArgument host input
    runWith host (workflow source) >>= either (throwIO . Failure) pure
  TierEntry {buildForPanel = workflow} -> do
    let (tier, question) = tierQuestion input
        require :: Either T.Text a -> IO a
        require = either (throwIO . Failure) pure
    if T.null question then throwIO (Failure ("Usage: /wf " <> name entry <> " " <> argument entry)) else pure ()
    emit host (object ["event" .= ("routing" :: T.Text), "tier" .= tierName tier])
    reply <- receive host >>= maybe (throwIO (Failure "Pi supplied no routing snapshot.")) pure
    let readReply = withObject "routing reply" $ \o -> do
          err <- o .:? "error"
          case err of
            Just message -> pure (Left message)
            Nothing -> Right <$> o .: "routing"
    routing <- either (throwIO . Failure . T.pack) require (parseEither readReply reply)
    panel <- require (selectPanel tier routing)
    runWithPanel panel host (workflow panel question) >>= require

-- Keep documents and script input out of process listings.
readArgument :: Host -> T.Text -> IO T.Text
readArgument host input
  | not (T.null input) = pure input
  | otherwise = receive host >>= \case
      Just (A.String body) -> pure body
      _ -> throwIO (Failure "Pi supplied no workflow input.")

-- Tool inputs come from Pi rather than the operator command line.
runTool :: Host -> ToolEntry -> IO T.Text
runTool host (ToolEntry _ _ fields handler) = do
  input <- receive host
  case input of
    Just v | conforms (schemaOf fields) v, Just args <- project fields v -> runProgram host (handler args)
    _ -> throwIO (Failure "Invalid tool arguments.")

execute :: (Host -> IO T.Text) -> IO ()
execute action = do
  host <- stdioHost
  result <- try (action host)
  case result of
    Right r -> emit host (object ["event" .= ("done" :: T.Text), "result" .= r])
    Left err -> do
      let message = case fromException err of
            Just (Failure m) -> m
            Nothing -> T.pack (displayException (err :: SomeException))
      emit host (object ["event" .= ("failed" :: T.Text), "error" .= message])
      exitFailure

main :: IO ()
main = do
  args <- getArgs
  case args of
    ["tools"] -> BL.putStrLn (A.encode
      [object ["name" .= n, "description" .= d, "parameters" .= schemaJson (schemaOf fs)]
        | ToolEntry n d fs _ <- tools])
    ["tool", n] -> case find (\(ToolEntry k _ _ _) -> k == T.pack n) tools of
      Nothing -> hPutStrLn stderr "agent-cat: no such tool" >> exitFailure
      Just t -> execute (\host -> runTool host t)
    ["list"] ->
      BL.putStrLn (A.encode [object (["name" .= name e, "summary" .= summary e, "argument" .= argument e] ++ case e of
        ScriptEntry {} -> ["multiline" .= True, "script" .= True]
        DocumentEntry {} -> ["multiline" .= True, "document" .= True]
        TierEntry {} -> ["multiline" .= True]
        Entry {} -> []) | e <- catalogue])
    ("run" : n : rest) -> case find ((== T.pack n) . name) catalogue of
      Nothing -> hPutStrLn stderr ("agent-cat: no workflow named " ++ n) >> exitFailure
      Just e -> execute (\host -> runEntry host e (T.pack (unwords rest)))
    _ -> hPutStrLn stderr "usage: agent-cat list | run NAME [ARGUMENT] | tools | tool NAME" >> exitFailure
