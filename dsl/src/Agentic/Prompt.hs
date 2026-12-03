{-# LANGUAGE FlexibleInstances #-}
{-# LANGUAGE TemplateHaskellQuotes #-}

-- |
-- Module      : Agentic.Prompt
-- Description : The @[prompt|…|]@ quoter.
--
-- A prompt is a block of text with @{name}@ holes. A hole names a Haskell
-- variable in scope whose type has a 'Says' instance. @{{@ is a literal brace.
--
-- The layout rule turns a carriage return and line feed into a line feed,
-- drops the blank lines at both ends, strips the common leading white space of
-- the other lines, and ends the text without a line feed.
module Agentic.Prompt (prompt, Says (..)) where

import Agentic.Answer (Verdict, objections)
import Data.Char (isAlphaNum, isSpace)
import Data.List (dropWhileEnd)
import Data.Text (Text)
import qualified Data.Text as T
import Language.Haskell.TH (Exp, Q, listE, mkName, varE)
import Language.Haskell.TH.Quote (QuasiQuoter (..))

-- | The one way a value is text inside a prompt.
class Says a where
  say :: a -> Text

instance Says Text where
  say = id

instance Says String where
  say = T.pack

instance Says Int where
  say = T.pack . show

-- | @Verdict.render@: the objections, separated by a semicolon and a space.
instance Says Verdict where
  say = T.intercalate (T.pack "; ") . objections

prompt :: QuasiQuoter
prompt =
  QuasiQuoter
    { quoteExp = stage . layout,
      quotePat = no,
      quoteType = no,
      quoteDec = no
    }
  where
    no = const (fail "a prompt is an expression")

layout :: String -> String
layout = joined . dedent . dropWhileEnd blank . dropWhile blank . lines . crlf
  where
    crlf ('\r' : '\n' : r) = '\n' : crlf r
    crlf (c : r) = c : crlf r
    crlf [] = []
    blank = all isSpace
    joined [] = ""
    joined xs = foldr1 (\a b -> a ++ '\n' : b) xs
    dedent ls = map (drop (length pre)) ls
      where
        pre = case map (takeWhile isSpace) (filter (not . blank) ls) of
          [] -> ""
          (p : ps) -> foldl common p ps
        common a b = map fst (takeWhile (uncurry (==)) (zip a b))

stage :: String -> Q Exp
stage s = [|T.concat $(listE (go "" s))|]
  where
    lit acc = [|T.pack $(lift' (reverse acc))|]
    lift' str = [|str|]
    go acc [] = [lit acc]
    go acc ('{' : '{' : r) = go ('{' : acc) r
    go acc ('{' : r) = case span ident r of
      (n@(c : _), '}' : r') | c == '_' || (c >= 'a' && c <= 'z') -> lit acc : [|say $(varE (mkName n))|] : go "" r'
      _ -> [fail ("`{` starts a hole `{name}`; write `{{` for a brace. At: " ++ take 24 ('{' : r))]
    go acc (c : r) = go (c : acc) r
    ident c = isAlphaNum c || c == '_' || c == '\''
