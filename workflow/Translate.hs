{-# LANGUAGE OverloadedStrings #-}

-- | Each section carries its own validated source, candidate and review history.
-- Only the proposed change crosses back from a model. A failed stage command
-- ends the dialogue before the final document can be returned.
module Translate (translate) where

import Agentic

stage :: Text -> [Text] -> Party
stage action args = command ("translate-" <> action) "python3" (["-I", "-X", "utf8", "workflow/translation/stage.py", action] ++ args)

consult :: Text -> Text -> Workflow Text
consult name context = do
  request <- ask (text (stage "prompt" [name]) context)
  proposed <- ask (text (model ("translate-" <> name)) request)
  ask (text (stage "accept" [name]) (context <> "\n" <> proposed))

-- The command owns the validated context. A bad proposal gets one fresh
-- attempt with a precise diagnostic, never a partial merge or a default.
prepareBrief :: Text -> Workflow Text
prepareBrief context = do
  request <- ask (text (stage "prompt" ["brief"]) context)
  let propose = ask . text (model "translate-brief")
      validate proposal = ask (text (stage "accept" ["brief"]) (context <> "\n" <> proposal))
  proposed <- propose request
  assessment <- askRecord ((,) <$> textField "accepted" <*> textField "problem")
    (stage "assess-brief" []) (context <> "\n" <> proposed)
  case assessment of
    Just (accepted, "") -> pure accepted
    Just (_, problem) -> do
      note "Rechecking an invalid translation brief"
      corrected <- propose (request <> "\n\nThe previous brief failed validation: " <> problem
        <> "\nReturn the complete corrected brief from the original data.")
      validate corrected
    Nothing -> validate proposed

-- Round names distinguish even identical candidates in the answer table.
-- The back-translator sees only the current translation. The fidelity reviewer
-- then compares its independent reading with the source.
revise :: [Text] -> Text -> Text -> Workflow Text
revise roles number current = do
  back <- consult ("back-" <> number) current
  requests <- askNamed [(role, text (stage "review-prompt" [number, role]) back) | role <- roles]
  reviews <- panelText [(role, text (model ("translate-" <> number <> "-" <> role)) request) | (role, request) <- requests]
  reviewed <- ask (text (stage "accept-reviews" [number]) (back <> "\n" <> reviews))
  consult ("synthesis-" <> number) reviewed

translate :: Text -> Workflow (Either Text Text)
translate input = do
  let document = (,,) <$> textField "target" <*> textListField "roles" <*> textListField "sections"
  prepared <- askRecord document (stage "prepare" []) input
  case prepared of
    Nothing -> pure (Left "Invalid translation document.")
    Just (target, roles, sections) -> do
      note ("Translating into " <> target)
      let prepare = if target == "English" then prepareBrief else consult "brief"
      completed <- process prepare roles "" sections
      Right <$> ask (text (stage "result" []) (jsonText (sections, completed)))
  where
    process _ _ _ [] = pure []
    process prepare roles previous (section : rest) = do
      source <- ask (text (stage "section" []) (section <> "\n" <> previous))
      brief <- prepare source
      strategy <- ask (text (stage "strategy" []) brief)
      draft <- consult "draft" brief
      final <- if strategy == "direct" then pure draft else revise roles "one" draft >>= revise roles "two"
      verified <- consult "verify" final
      (verified :) <$> process prepare roles verified rest
