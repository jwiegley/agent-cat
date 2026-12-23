{-# LANGUAGE GADTs #-}
{-# LANGUAGE LambdaCase #-}
{-# LANGUAGE OverloadedStrings #-}
{-# LANGUAGE RankNTypes #-}

-- |
-- Module      : Agentic.Engine
-- Description : The interpreter of a workflow against a host.
--
-- The engine sends each question to a host as a JSON event and reads the reply
-- as a JSON value. Its state is the next step number and the answer table.
--
-- The answer table realizes @execRequest@ of
-- @model\/Agentic\/Core\/AnnotatedExec.lean@. A question that is not an effect
-- and whose bare question is in the table is reused. An effect is always put,
-- and it empties the table. A successful run therefore denotes in one world:
--
-- > runWith (hostOf w) p = pure (run w p)
module Agentic.Engine
  ( Host (..),
    Failure (..),
    runWith,
    runWithPanel,
    runProgram,
    stdioHost,
    render,
    answerSpec,
    nudge,
    decode,
    answerOfExit,
    sayAnswer,
    answerJson,
  )
where

import Agentic.Answer
import Agentic.Routing (Panel, Tier, panelTiers, tierName)
import Agentic.Schema (decodeJson, jsonText, renderSchema, schemaJson)
import Agentic.Script (Context (..), Message (..), ToolReply (..), Form (..), Live (..), Program, embed, interpretProgram)
import Agentic.Workflow
import Control.Exception (Exception, throwIO)
import Control.Monad (forM, forM_, unless)
import Data.Aeson (Value (..), (.=))
import qualified Data.Aeson as A
import qualified Data.Aeson.Key as K
import qualified Data.Aeson.KeyMap as KM
import Data.Aeson.Types (Parser, parseEither)
import qualified Data.ByteString.Char8 as B
import qualified Data.ByteString.Lazy as BL
import Data.Functor.Const (Const (..))
import Data.IORef
import Data.List (nub, (!?))
import qualified Data.Map.Strict as M
import Data.Maybe (fromMaybe)
import Data.Text (Text)
import qualified Data.Text as T
import Data.Type.Equality ((:~:) (Refl))
import System.IO

-- | A host answers questions. 'emit' receives one event, and 'receive' returns
-- the next reply, or 'Nothing' when the host has gone.
data Host = Host {emit :: Value -> IO (), receive :: IO (Maybe Value)}

newtype Failure = Failure Text
  deriving (Show)

instance Exception Failure

data SomeQ where
  SomeQ :: Question a -> SomeQ

data Ans where
  Ans :: Code a -> a -> Ans

-- | @Exec.answerSpec@: what the addressee must say for 'decode' to read it.
answerSpec :: Code a -> Text
answerSpec = \case
  CText -> "Reply with the text itself and nothing else."
  CVerdict -> "Reply with exactly APPROVE if acceptable, or OBJECTION: <one line> if not."
  CFlag -> "Reply with exactly yes or no."
  CAck -> "Do what was asked, then reply with exactly DONE."
  CJson s -> "Reply with exactly one JSON value matching this schema and nothing else: " <> renderSchema s

-- | The text sent to an agent: the words, then the answer format. A person
-- and a command receive the words alone.
--
-- An agent that has used its tools tends to explain what it found, and
-- 'decode' reads a verdict or a flag from the whole reply. The last line of
-- the text therefore says that a program reads the final message.
render :: Question a -> Text
render q = case qWho q of
  Person _ -> qPrompt q
  Command {} -> qPrompt q
  _ -> qPrompt q <> "\n\n" <> answerSpec (qCode q) <> "\n" <> finalOnly
  where
    finalOnly = "A program reads your final message. It must hold the answer in that format and no other text."

-- | @Exec.nudge@: what a second attempt adds.
nudge :: Code a -> Text -> Text
nudge c reply =
  "\n\n[Your previous reply could not be read as a " <> codeName c <> ": " <> T.strip reply <> "\n" <> answerSpec c <> "]"

-- | @Exec.Decode@: the answer that a reply states, if it states one. Only a
-- flag and a structured answer may be unreadable.
decode :: Code a -> Text -> Maybe a
decode = \case
  CText -> Just
  CVerdict -> Just . decodeVerdict
  CFlag -> decodeFlag
  CAck -> const (Just ())
  CJson s -> decodeJson s

-- | The answer of a command, from its exit status and its output. A flag is
-- the success of the command. A verdict is approval on success, and otherwise
-- the first line of the output. The other codes have no value that could
-- stand for a failure, so a failed command gives 'Left'.
answerOfExit :: Code a -> Int -> Text -> Either Text a
answerOfExit c status out = case c of
  CFlag -> Right (status == 0)
  CVerdict
    | status == 0 -> Right approve
    | otherwise -> Right (objecting [firstLine])
  CText | status == 0 -> Right out
  CAck | status == 0 -> Right ()
  CJson s | status == 0 -> maybe (Left "the command printed no JSON value of its schema") Right (decodeJson s out)
  _ -> Left ("the command exited " <> T.pack (show status) <> ": " <> firstLine)
  where
    firstLine = case answerLines out of
      (l : _) -> l
      [] -> "exited " <> T.pack (show status)

-- | @Report.sayAnswer@: an answer in the words of its code, for a reader.
sayAnswer :: Code a -> a -> Text
sayAnswer c a = case c of
  CText -> a
  CVerdict -> sayVerdict a
  CFlag -> sayFlag a
  CAck -> "done"
  CJson _ -> jsonText a

-- | An answer as data.
answerJson :: Code a -> a -> Value
answerJson c a = case c of
  CText -> String a
  CVerdict -> case tag a of
    Approved -> A.object ["tag" .= ("approve" :: Text)]
    Refused -> A.object ["tag" .= ("declined" :: Text)]
    Objected -> A.object ["tag" .= ("object" :: Text), "objections" .= objections a]
  CFlag -> Bool a
  CAck -> Null
  CJson _ -> a

partyJson :: Addressee -> Value
partyJson = \case
  Model n -> A.object ["kind" .= ("model" :: Text), "name" .= n]
  Tool n -> A.object ["kind" .= ("tool" :: Text), "name" .= n]
  Person n -> A.object ["kind" .= ("person" :: Text), "name" .= n]
  Command n cmd args -> A.object ["kind" .= ("command" :: Text), "name" .= n, "argv" .= (cmd : args)]

baseFields :: Int -> Int -> Question a -> [(K.Key, Value)]
baseFields i group q =
  [ "id" .= i,
    "group" .= group,
    "code" .= codeName (qCode q),
    "intent" .= (case qIntent q of Consult -> "consult"; Observe -> "observe"; Effect -> "effect" :: Text),
    "party" .= partyJson (qWho q),
    "model" .= scopeModel (qScope q),
    "mode" .= scopeMode (qScope q),
    "draw" .= qDraw q,
    "prompt" .= qPrompt q
  ]
    ++ case qCode q of
      CJson s -> ["schema" .= schemaJson s]
      _ -> []

event :: Text -> [(K.Key, Value)] -> Value
event name pairs = A.object (("event" .= name) : pairs)

-- | Run a workflow against a host. It returns the answer, or throws a
-- 'Failure' when the host fails or a reply stays unreadable.
runWith :: Host -> Workflow a -> IO a
runWith host = runProgram host . embed

-- | Run the same dialogue, identifying the tier of each physical request by
-- its assignment rather than every tier in which the model happens to occur.
runWithPanel :: Panel -> Host -> Workflow a -> IO a
runWithPanel p host = interpret (panelTiers p) host . embed

-- | D3. The data sent with a live request and the projection of its answer.
-- Choices travel by index. A label is not an identifier.
liveSpec :: Live scope a -> (Text, Text, Value, Value -> Parser a)
liveSpec = \case
  Send body -> ("send", body, Null, A.parseJSON)
  Inspect -> ("context", "Inspect conversation", Null, A.withObject "context" $ \o ->
    Context <$> o A..: "model" <*> o A..: "tokens" <*> o A..: "window"
      <*> (o A..: "messages" >>= traverse readMessage))
  Models -> ("models", "Available models", Null, A.parseJSON)
  SelectModel ref -> ("selectModel", ref, A.String ref, \v ->
    unless (v == A.String ref) (fail "Pi did not select the requested model"))
  Tools -> ("tools", "Callable tools", Null, A.parseJSON)
  CallTool name args -> ("callTool", name, A.object ["name" .= name, "args" .= args],
    A.withObject "tool result" $ \o -> ToolReply <$> o A..: "text" <*> o A..: "details")
  QuestionForm form -> case form of
    YesNo title -> ("yesNo", title, Null, A.parseJSON)
    LongForm title -> ("longForm", title, Null, A.parseJSON)
    Choose title xs -> ("choose", title, A.toJSON xs, \v -> A.parseJSON v >>= choice xs)
    ChooseMany title xs -> ("chooseMany", title, A.toJSON xs, \v -> do
      indices <- A.parseJSON v
      unless (not (null indices) && indices == nub indices) (fail "invalid selection")
      traverse (choice xs) indices)
  where
    readMessage = A.withObject "message" $ \o -> do
      role <- o A..: "role"
      case role :: Text of
        "user" -> UserMessage <$> o A..: "text"
        "assistant" -> AssistantMessage <$> o A..: "text"
        _ -> fail "unexpected conversation role"
    choice xs i = maybe (fail "invalid choice index") pure (xs !? i)

-- | Live exchanges share the step counter with embedded workflows. They
-- cannot be batched, answered from the table or retried by the decoder.
runProgram :: Host -> Program scope a -> IO a
runProgram = interpret M.empty

interpret :: M.Map (Addressee, Maybe Text) Tier -> Host -> Program scope a -> IO a
interpret assignments host program = do
  next <- newIORef (1 :: Int)
  table <- newIORef (M.empty :: M.Map Key Ans)
  let go :: Workflow b -> IO b
      go = \case
        Done a -> pure a
        Note t p -> emit host (event "note" ["text" .= t]) >> go p
        Ask qs k -> do
          let questions = getConst (runAsks (\q -> Const [SomeQ q]) qs)
          answers <-
            if any (\(SomeQ q) -> qIntent q == Effect) questions
              then concat <$> mapM (\q -> serve next table [q]) questions
              else serve next table questions
          rest <- newIORef answers
          x <-
            runAsks
              ( \q -> do
                  remaining <- readIORef rest
                  case remaining of
                    Ans c a : more | Just Refl <- sameCode c (qCode q) -> writeIORef rest more >> pure a
                    _ -> throwIO (Failure "the engine lost an answer")
              )
              qs
          go (k x)
  interpretProgram program go $ \request -> do
    i <- atomicModifyIORef' next (\n -> (n + 1, n))
    writeIORef table M.empty
    let (code, title, params, project) = liveSpec request
    emit host (event "ask" ["id" .= i, "group" .= i, "intent" .= ("live" :: Text),
      "party" .= A.object ["kind" .= ("live" :: Text), "name" .= code],
      "code" .= code, "prompt" .= title, "params" .= params])
    reply <- receive host >>= maybe (throwIO (Failure "the host closed during a live exchange")) pure
    let readAnswer = A.withObject "live reply" $ \o -> do
          ident <- o A..: "id"
          unless (ident == i) (fail "mismatched live reply id")
          err <- o A..:? "error"
          case err of
            Just message -> fail message
            Nothing -> do
              value <- o A..: "value"
              result <- project value
              pure (value, result)
    (value, a) <- either (throwIO . Failure . T.pack) pure (parseEither readAnswer reply)
    let display = case value of
          String s -> s
          _ -> jsonText value
    emit host (event "answer" ["id" .= i, "raw" .= display, "value" .= value, "say" .= display])
    pure a
  where
    questionFields :: Int -> Int -> Question x -> [(K.Key, Value)]
    questionFields i group q = baseFields i group q ++
      ["tier" .= tierName tier | Just tier <- [M.lookup (qWho q, scopeModel (qScope q)) assignments]]
    serve :: IORef Int -> IORef (M.Map Key Ans) -> [SomeQ] -> IO [Ans]
    serve next table questions = do
      group <- readIORef next
      -- Number each question, and split the group into the questions that the
      -- table answers and the questions that are put.
      numbered <- forM questions $ \sq -> do
        i <- atomicModifyIORef' next (\n -> (n + 1, n))
        pure (i, sq)
      known <- readIORef table
      let first = M.fromListWith (\_ old -> old) [(key q, i) | (i, SomeQ q) <- reverse numbered, qIntent q /= Effect]
          source (i, SomeQ q)
            | qIntent q == Effect = Nothing
            | Just a <- M.lookup (key q) known = Just (Right a)
            | Just j <- M.lookup (key q) first, j /= i = Just (Left j)
            | otherwise = Nothing
      answered <- newIORef (M.empty :: M.Map Int Ans)
      forM_ numbered $ \n@(i, SomeQ q) -> case source n of
        Nothing -> emit host (event "ask" (questionFields i group q ++ ["attempt" .= (0 :: Int), "send" .= render q]))
        Just (Right ans@(Ans c a)) -> do
          modifyIORef' answered (M.insert i ans)
          emit host (event "reuse" (questionFields i group q ++ ["value" .= answerJson c a, "say" .= sayAnswer c a]))
        Just (Left _) -> pure ()
      let pending = M.fromList [(i, sq) | n@(i, sq) <- numbered, Nothing <- [source n]]
      await group answered pending (M.map (const (0 :: Int)) pending)
      done <- readIORef answered
      -- A question repeated inside one group is answered by its first
      -- occurrence.
      out <- forM numbered $ \n@(i, SomeQ q) -> case source n of
        Just (Left j) | Just ans@(Ans c a) <- M.lookup j done -> do
          emit host (event "reuse" (questionFields i group q ++ ["value" .= answerJson c a, "say" .= sayAnswer c a]))
          pure ans
        _ -> maybe (throwIO (Failure "the engine lost an answer")) pure (M.lookup i done)
      if any (\(SomeQ q) -> qIntent q == Effect) questions
        then writeIORef table M.empty
        else modifyIORef' table (M.union (M.fromList [(key q, a) | ((_, SomeQ q), a) <- zip numbered out]))
      pure out
      where
        await group answered pending attempts = unless (M.null pending) $ do
          reply <- receive host >>= maybe (throwIO (Failure "the host closed before every question was answered")) pure
          let field k = case reply of
                Object o -> KM.lookup k o
                _ -> Nothing
              str k = case field k of
                Just (String s) -> Just s
                _ -> Nothing
              ident = case field "id" of
                Just (Number n) -> Just (round n :: Int)
                _ -> Nothing
          case ident >>= \i -> (,) i <$> M.lookup i pending of
            Nothing -> await group answered pending attempts
            Just (i, SomeQ q) -> do
              forM_ (str "error") $ \e -> throwIO (Failure ("step " <> T.pack (show i) <> ": " <> e))
              let raw = fromMaybe "" (str "text")
                  c = qCode q
                  result = case (qWho q, field "exit") of
                    (Command {}, Just (Number n)) -> either (Left . Just) Right (answerOfExit c (round n) raw)
                    _ -> maybe (Left Nothing) Right (decode c raw)
              case result of
                Right a -> do
                  emit host (event "answer" ["id" .= i, "raw" .= raw, "value" .= answerJson c a, "say" .= sayAnswer c a])
                  modifyIORef' answered (M.insert i (Ans c a))
                  await group answered (M.delete i pending) attempts
                Left (Just e) -> throwIO (Failure ("step " <> T.pack (show i) <> ": " <> e))
                Left Nothing
                  | M.findWithDefault 0 i attempts >= 1 ->
                      let target = maybe "" (<> ": ") (scopeModel (qScope q))
                      in throwIO (Failure ("step " <> T.pack (show i) <> ": " <> target <> "no " <> codeName c <> " could be read from: " <> T.strip raw))
                  | otherwise -> do
                      emit host (event "unreadable" ["id" .= i, "raw" .= raw])
                      emit host (event "ask" (questionFields i group q ++ ["attempt" .= (1 :: Int), "send" .= (render q <> nudge c raw)]))
                      await group answered pending (M.insert i 1 attempts)

-- | The host on the standard streams: one JSON value on each line.
stdioHost :: IO Host
stdioHost = do
  hSetBuffering stdout LineBuffering
  hSetBinaryMode stdout True
  hSetBinaryMode stdin True
  let next = do
        eof <- isEOF
        if eof
          then pure Nothing
          else do
            line <- B.getLine
            maybe next (pure . Just) (A.decodeStrict line)
  pure Host {emit = \v -> B.putStrLn (BL.toStrict (A.encode v)) >> hFlush stdout, receive = next}
