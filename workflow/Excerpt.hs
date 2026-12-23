{-# LANGUAGE OverloadedStrings #-}

-- | A model-facing handler that reads through Pi, not through the filesystem.
module Excerpt (excerpt) where

import Agentic
import Data.Aeson (object, (.=))

excerpt :: Text -> ToolScript Text
excerpt path = evalStateT readExcerpt ()
  where
    readExcerpt = do
      reply <- callTool "read" (object ["path" .= path, "limit" .= (5 :: Int)])
      pure (toolText reply)
