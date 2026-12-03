{-# LANGUAGE OverloadedStrings #-}
{-# LANGUAGE QuasiQuotes #-}

-- | The smallest complete workflow: two questions and an act.
module Hello (hello) where

import Agentic

hello :: Workflow Text
hello = do
  subject <- ask (text (model "namer") [prompt|
    Name one thing worth greeting.
    {brief}|])
  greeting <- ask (text (model "greeter") [prompt|
    Write a greeting for this, and nothing else:
    {subject}
    {brief}|])
  act (tool "say") [prompt|
    Say it:
    {greeting}|]
  pure greeting
  where
    brief :: Text
    brief = "Reply in one short line."
