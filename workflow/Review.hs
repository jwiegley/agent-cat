{-# LANGUAGE OverloadedStrings #-}
{-# LANGUAGE QuasiQuotes #-}

-- | Review the uncommitted change of the project. Three reviewers read the
-- diff together, an editor writes one report, a critic checks the report under
-- a bounded revision, and the owner decides whether the report is saved.
module Review (review) where

import Agentic
import Data.String.Interpolate (i, __i)
import qualified Data.Text as T

review :: Text -> Workflow Text
review focus = do
  note "Reading the uncommitted change"
  diff <- ask (text (runs "git" ["diff", "HEAD"]) "")
  if T.null (T.strip diff)
    then pure "There is no uncommitted change to review."
    else do
      note "Three reviewers read the change"
      findings <-
        panelText
          [ ( name,
              text
                (model name)
                [__i|
              You review a change to a software project. Read the diff below, and read
              the files around it where that helps. Report only #{lens}
              #{emphasis}
              List each finding on one line as `file:line: finding`. Reply NONE if you
              have no finding.

              #{diff}|]
            )
          | (name, lens) <- lenses
          ]
      note "The editor writes the report"
      draft <-
        ask
          ( text
              editor
              [__i|
        Three reviewers read one change. Their findings follow, each in a block
        named for its reviewer. Write one review report in Markdown. Remove
        duplicates, order the findings by severity, and omit a section that has no
        finding. Begin with a one-paragraph summary.

        #{findings}|]
          )
      note "The critic checks the report against the change"
      outcome <-
        reviseWith
          AbandonOnRefusal
          2
          draft
          ( \report ->
              ask
                ( verdict
                    (model "critic")
                    [__i|
              Check this review report against the diff that it reviews. Object if the
              report states a finding that the diff does not support, or if it omits a
              serious defect that the diff shows. Approve a report that is sound, and do
              not explain an approval.

              <report>
              #{report}
              </report>

              #{diff}|]
                )
          )
          ( \report objections ->
              ask
                ( text
                    editor
                    [__i|
              Revise this review report to answer the objections. Reply with the whole
              revised report and nothing else.

              <report>
              #{report}
              </report>

              Objections: #{say objections}|]
                )
          )
      report <- case outcome of
        Settled r -> note "The critic approved the report" >> pure r
        Unsettled r -> note "The critic still objects, and the report is the last revision" >> pure r
        Abandoned r -> note "The critic gave no answer, and the report is unchecked" >> pure r
      keep <-
        ask
          ( flag
              (person "owner")
              [__i|
        Save this review as REVIEW.md?

        #{report}|]
          )
      when keep $
        act
          (tool "writer")
          [__i|
        Write exactly the following text to the file REVIEW.md in the current
        directory, replacing any earlier content.

        #{report}|]
      pure report
  where
    editor = model "editor" `thinking` "high"

    emphasis :: Text
    emphasis = if T.null (T.strip focus) then "" else [i|The author asks for particular attention to: #{focus}|]

    lenses :: [(Text, Text)]
    lenses =
      [ ("correctness", "defects of behavior: wrong results, unhandled cases, and broken callers."),
        ("simplicity", "needless complexity: code that a shorter or plainer form would replace."),
        ("evidence", "claims without evidence: changed behavior that no test or check covers.")
      ]
