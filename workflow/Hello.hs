{-# LANGUAGE OverloadedStrings #-}
{-# LANGUAGE QuasiQuotes #-}

-- | The smallest complete workflow: two questions and an act.
module Hello (hello) where

import Agentic
import Data.String.Interpolate (__i)

hello :: Workflow Text
hello = do
  subject <-
    ask
      ( text
          (model "namer")
          [__i|
    Name one thing worth greeting.
    #{brief}|]
      )
  greeting <-
    ask
      ( text
          (model "greeter")
          [__i|
    Write a greeting for this, and nothing else:
    #{subject}
    #{brief}|]
      )
  act
    (tool "say")
    [__i|
    Say it:
    #{greeting}|]
  pure greeting
  where
    brief :: Text
    brief = "Reply in one short line."
