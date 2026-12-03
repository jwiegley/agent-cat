{-# LANGUAGE OverloadedStrings #-}

-- | The workflows that the engine can run.
module Catalogue (Entry (..), catalogue) where

import Agentic (Text, Workflow)
import Harden (harden)
import Hello (hello)
import Review (review)

-- | One workflow: its name, a summary, what its argument means, and the
-- workflow that an argument selects. The text that a workflow returns is the
-- result of the run.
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
