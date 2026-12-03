{-# LANGUAGE OverloadedStrings #-}

module Catalogue (Entry (..), catalogue) where

import Agentic (Text, Workflow)
import Harden (harden)
import Hello (hello)
import Review (review)

data Entry = Entry
  { name :: Text,
    summary :: Text,
    argument :: Text,
    build :: Text -> Workflow Text
  }

catalogue :: [Entry]
catalogue =
  [ Entry "hello" "Name a subject, greet it, and say the greeting." "" (const hello),
    Entry "harden" "Draft a patch, review it by a panel of three, and apply it on consent." "what the patch must do" harden,
    Entry "review" "Review the uncommitted change, and save the report on consent." "what to attend to (optional)" review
  ]
