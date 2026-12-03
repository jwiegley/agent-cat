{-# LANGUAGE OverloadedStrings #-}

-- | The executable @agent-cat@: list the catalogue, or run one workflow as a
-- stream of JSON lines.
module Main (main) where

import Agentic.Engine
import Catalogue
import Control.Exception (SomeException, displayException, fromException, try)
import Data.Aeson (object, (.=))
import qualified Data.Aeson as A
import qualified Data.ByteString.Lazy.Char8 as BL
import Data.List (find)
import qualified Data.Text as T
import System.Environment (getArgs)
import System.Exit (exitFailure)
import System.IO (hPutStrLn, stderr)

main :: IO ()
main = do
  args <- getArgs
  case args of
    ["list"] ->
      BL.putStrLn (A.encode [object ["name" .= name e, "summary" .= summary e, "argument" .= argument e] | e <- catalogue])
    ("run" : n : rest) -> case find ((== T.pack n) . name) catalogue of
      Nothing -> hPutStrLn stderr ("agent-cat: no workflow named " ++ n) >> exitFailure
      Just e -> do
        host <- stdioHost
        result <- try (runWith host (build e (T.pack (unwords rest))))
        case result of
          Right r -> emit host (object ["event" .= ("done" :: T.Text), "result" .= r])
          Left err -> do
            let message = case fromException err of
                  Just (Failure m) -> m
                  Nothing -> T.pack (displayException (err :: SomeException))
            emit host (object ["event" .= ("failed" :: T.Text), "error" .= message])
            exitFailure
    _ -> hPutStrLn stderr "usage: agent-cat list | agent-cat run NAME [ARGUMENT]" >> exitFailure
