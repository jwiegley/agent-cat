{-# LANGUAGE OverloadedStrings #-}
{-# LANGUAGE QuasiQuotes #-}

-- | Draft a patch, review it by a panel of three under a bounded revision,
-- and apply it if the owner agrees.
module Harden (harden) where

import Agentic

guide :: Text
guide = "House style: two-space indent, no tabs, every public name documented, and failures returned rather than raised."

verdictSpec :: Text
verdictSpec = "Reply with exactly APPROVE if acceptable, or OBJECTION: <one line> if not."

flagSpec :: Text
flagSpec = "Reply with exactly yes or no."

harden :: Text -> Workflow Text
harden spec = do
  draft <- ask (text author [prompt|
    Draft a patch satisfying:
    {spec}
    Reply with a unified diff only.|])
  result <- reviseWith AmendOnRefusal 2 draft review amend
  case result of
    Settled patch -> do
      ok <- ask (flag (person "owner") [prompt|
        Apply this patch?
        {patch}
        {flagSpec}|])
      when ok $ act (tool "apply") [prompt|
        Apply:
        {patch}
        Write the patched file here, then reply DONE.|]
      pure patch
    other -> pure (candidate other)
  where
    author = model "author" `servedBy` "deep"

    review patch =
      panel
        [ verdict (model "reviewer-correct") [prompt|
            {guide}
            Is this patch correct?
            {patch}
            {verdictSpec}|],
          verdict (model "reviewer-secure") [prompt|
            {guide}
            Is this patch secure?
            {patch}
            {verdictSpec}|],
          verdict (model "reviewer-simple") [prompt|
            Could this patch be simpler?
            {patch}
            {verdictSpec}|]
        ]

    amend patch objections = ask (text author [prompt|
      {guide}
      Revise this patch:
      {patch}
      {objections}
      Reply with the revised diff only.|])
