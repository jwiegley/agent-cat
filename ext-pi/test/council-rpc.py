#!/usr/bin/env python3
"""Offline Pi RPC delivery test and fixture preparation for an interactive trial.

Required host paths: COUNCIL_TEST_NODE, COUNCIL_TEST_PI_CLI, WF_COUNCIL_RUNNER,
AGENT_CAT_COUNCIL_BATCH. Each is an explicit local worktree build or test binary.
The only approval this harness can grant is for the exact synthetic fixture below.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import queue
import subprocess
import tempfile
import threading
import time
import uuid

HERE = Path(__file__).resolve().parents[1]
MODEL = ("agent-cat-faux", "faux-1")
SEATS = ["first-p/fixture-a", "second-p/fixture-b", "missing-p/fixture-c"]
QUESTION = ("For a public JSON API, should elapsed time be integer milliseconds or a string such as 1.2 s? "
            "Recommend one field name and one test. Keep it brief.")
REQUEST = dict(scope="work", question=QUESTION, seats=SEATS, synthesizer=SEATS[0])


def required_path(key):
    path = Path(os.environ[key])
    assert path.is_absolute(), key
    return str(path.resolve(strict=True))


def dump(path, value):
    path.write_text(json.dumps(value), encoding="utf-8")


class Pi:
    def __init__(self, root, name, script, allow=None, fork=None, excluded=None, extra_env=None, extra_extensions=(), tools=None, prepare=None, entry=None):
        self.allow = allow
        self.excluded = excluded or []
        self.events = []
        self.q = queue.Queue()
        self.deadline = time.monotonic() + 90
        self.dir = root / name
        self.dir.mkdir()
        for child in ["agent", "home", "config", "work"]:
            (self.dir / child).mkdir()
        dump(self.dir / "faux.json", script)
        # Only selected and deselected; never prompted. Even its dummy URL cannot reach a provider.
        dump(self.dir / "agent/models.json", {"providers": {"council-inert": {
            "baseUrl": "http://127.0.0.1:0", "apiKey": "unused-fixture", "api": "openai-completions",
            "models": [{"id": "idle-only"}]}}})
        if prepare:
            prepare(self.dir)
        sessions = ["--session-dir", str(self.dir / "sessions")]
        if fork is not None:
            sessions.extend(["--fork", str(fork)])
        env = {"PATH": os.environ["PATH"], "HOME": str(self.dir / "home"), "LANG": "en_US.UTF-8",
               "XDG_CONFIG_HOME": str(self.dir / "config"), "PI_CODING_AGENT_DIR": str(self.dir / "agent"),
               "AGENT_CAT_STATE_DIR": str(root / "state"), "AGENT_CAT_FAUX_SCRIPT": str(self.dir / "faux.json"),
               "AGENT_CAT_COUNCIL_BATCH": required_path("AGENT_CAT_COUNCIL_BATCH"), "WF_COUNCIL_MODE": "fixture",
               "WF_COUNCIL_ROSTER": str(root / "roster.json"), "WF_COUNCIL_FIXTURE_TABLE": str(root / "cases.json"),
               "WF_COUNCIL_RUNNER": required_path("WF_COUNCIL_RUNNER"), "PYTHONDONTWRITEBYTECODE": "1", "PI_TELEMETRY": "0"}
        if excluded is not None:
            env["WF_COUNCIL_EXCLUSIONS"] = json.dumps(excluded)
        # Managed sessions get consult configuration from their entry, never from process defaults.
        if entry is not None:
            env = {k: v for k, v in env.items() if k != 'AGENT_CAT_COUNCIL_BATCH' and not k.startswith('WF_COUNCIL_')}
        if extra_env:
            env.update(extra_env)
        self.p = subprocess.Popen([required_path("COUNCIL_TEST_NODE"), required_path("COUNCIL_TEST_PI_CLI"),
            "--mode", "rpc", "--offline", *sessions, "--approve", "--no-context-files",
            "--no-builtin-tools", "--tools", tools or "agent_cat_council,agent_cat_workflow",
            "--no-mcp", "--no-skills", "--no-prompt-templates", "--no-extensions", "-e", str(entry or HERE / "src/index.ts"),
            "-e", str(HERE / "test/fixtures/faux-model.ts"),
            *[arg for extension in extra_extensions for arg in ("-e", str(extension))], "--model", "/".join(MODEL)], stdin=subprocess.PIPE,
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, cwd=self.dir / "work", env=env, encoding="utf-8")
        def read():
            for line in self.p.stdout:
                self.q.put(line)
            self.q.put(None)
        threading.Thread(target=read, daemon=True).start()

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.p.stdin.close()
        try:
            self.p.wait(timeout=5)
        except subprocess.TimeoutExpired:
            self.p.kill()
            self.p.wait()
        self.p.stdout.close()

    def send(self, **msg):
        print(json.dumps(msg), file=self.p.stdin, flush=True)

    def consume(self):
        line = self.q.get(timeout=max(.1, self.deadline - time.monotonic()))
        assert line is not None, f"Pi exited: {self.p.poll()}"
        event = json.loads(line)
        self.events.append(event)
        if event.get("type") == "extension_ui_request":
            method = event["method"]
            if method == "confirm":
                text = event.get("message", "")
                review = json.loads(text.rsplit("\n", 1)[-1]) if event.get("title") == "Run this council and return its verified decision?" else {}
                exact = (review.get("request") == REQUEST and review.get("mode") == "fixture"
                       and review.get("excluded") == self.excluded
                       and f'Explicit work-roster exclusions: {", ".join(self.excluded) if self.excluded else "none"}' in text
                       and review.get("providerCalls") == 0 and review.get("alternateRoutes") == []
                       and review.get("maxSeatRuns") == len(SEATS) and review.get("maxSynthesisRuns") == 1
                       and review.get("generationLimitPerStage") == 1 and review.get("quorum") == 2
                       and f'Recipient: {"/".join(MODEL)} in this Pi session' in text)
                self.send(type="extension_ui_response", id=event["id"], confirmed=exact and self.allow is True)
                assert exact and self.allow is not None, "unexpected confirmation in offline harness"
                self.allow = None
            elif method in ("select", "input", "editor"):
                self.send(type="extension_ui_response", id=event["id"], cancelled=True)
                raise AssertionError("unexpected dialog")
        return event

    def until(self, predicate, start=0):
        for event in self.events[start:]:
            if predicate(event):
                return event
        while time.monotonic() < self.deadline:
            event = self.consume()
            if predicate(event):
                return event
        raise AssertionError("RPC deadline")

    def command(self, kind, **params):
        ident = uuid.uuid4().hex
        self.send(type=kind, id=ident, **params)
        reply = self.until(lambda e: e.get("type") == "response" and e.get("id") == ident)
        assert reply["success"], f"RPC refused {kind}"
        return reply.get("data")

    def state(self):
        state = self.command("get_state")
        assert (state["model"]["provider"], state["model"]["id"]) == MODEL, "wrong model: no prompt sent"
        return state["sessionId"]

    def notice(self, needle, start=0):
        return self.until(lambda e: e.get("method") == "notify" and needle in e.get("message", ""), start)


def fixture(root, recommendation, excluded=None):
    """Write only synthetic policy and replies, without launching a process."""
    full = SEATS + (excluded or [])
    dump(root / "roster.json", {"version": 2, "local": {"providers": []}, "scopes": {"work": {"levels": {"super": {"role": "work-super"}}}},
                              "roles": [{"name": "work-super", "models": full}],
                              "accounts": {m.split("/")[0]: {"scope": "work"} for m in full}})
    dump(root / "cases.json", {"version": 1, "seats": {
        m: {"reply": {"position": f"Use integer milliseconds in {key}.", "reasons": ["Make the unit explicit."],
                      "caveats": ["Check that the integer is nonnegative."]}}
        for m, key in zip(SEATS, ["elapsed_ms", "elapsedMs"])},
        "synthesis": {SEATS[0]: {"reply": {"recommendation": recommendation, "agreements": ["integer milliseconds"],
            "dissent": [f"{SEATS[1]} prefers elapsedMs."], "uncertainties": ["Existing API casing is unknown."]}}}})


def check(root):
    nonce = uuid.uuid4().hex
    fixture(root, nonce)
    # The probe can supply the nonce ONLY by matching the actual model-facing tool result.
    # Its harmless status tool deliberately echoes the capture, separately from the stored council receipt.
    script = [{"toolCall": {"id": "origin-council", "name": "agent_cat_council", "arguments": REQUEST}},
              {"toolCall": {"id": "consumer", "name": "agent_cat_workflow", "arguments": {"action": "status"},
                            "fromResult": {"runId": '"recommendation":"([0-9a-f]{32})"'}}}, {"text": "fixture done"}]
    with Pi(root, "origin", script, True) as origin:
        origin_id = origin.state()
        origin.command("prompt", message="Run the offline council fixture and consume its decision.")
        origin.until(lambda e: e.get("type") == "agent_end")
        messages = origin.command("get_messages")["messages"]
        receipts = [m for m in messages if m.get("role") == "toolResult" and m.get("toolName") == "agent_cat_council"]
        if len(receipts) != 1 or receipts[0].get("isError"):
            details = [(m.get("role"), m.get("toolName"), m.get("stopReason"),
                        m.get("errorMessage", "")[:240],
                        [(b.get("type"), b.get("name"), (b.get("text") or "")[:180])
                         for b in m["content"] if isinstance(b, dict)])
                       for m in messages if isinstance(m.get("content"), list)]
            raise AssertionError(f"offline council missing/refused; confirmation outstanding={origin.allow}; messages={details}")
        receipt = receipts[0]
        assert nonce not in json.dumps(receipt), "result value persisted in council tool message"
        rid = receipt["details"]["runId"]
        artifact = (root / "state/councils" / rid / "runtime/result.json").read_bytes()
        assert hashlib.sha256(artifact).hexdigest() == receipt["details"]["sha256"]
        value = json.loads(artifact)["result"]["value"]
        assert (value["valid"], value["requested"], value["status"]) == (2, 3, "partial")
        assert value["decisions"][0]["recommendation"] == nonce
        assert any(b.get("id") == "consumer" and b.get("arguments", {}).get("runId") == nonce
                   for m in messages if m.get("role") == "assistant" and isinstance(m.get("content"), list) for b in m["content"]), "next model context did not consume result"
        origin.notice(nonce)
        before = len(origin.events)
        origin.command("prompt", message="/wf-council-result " + rid)
        origin.notice(nonce, before)
        # Fork an actual persisted Pi session prefix through the council receipt, not the
        # consumer's later assistant message. Contents the agent repeats are ordinary history.
        entries = []
        for line in Path(origin.command("get_state")["sessionFile"]).read_text().splitlines():
            entry = json.loads(line)
            entries.append(line)
            if entry.get("message", {}).get("toolCallId") == "origin-council":
                break
        assert entries and json.loads(entries[-1]).get("message") == receipt, "no persisted council receipt"
        prefix = root / "receipt-prefix.jsonl"
        prefix.write_text("\n".join(entries) + "\n", encoding="utf-8")
        assert nonce not in prefix.read_text() and rid in prefix.read_text()
        with Pi(root, "peer", [script[1]], fork=prefix) as peer:
            assert peer.state() != origin_id
            assert receipt in peer.command("get_messages")["messages"], "peer did not receive copied receipt"
            peer.command("prompt", message="/wf-council-result " + rid)
            peer.notice("No retained council result")
            peer.command("prompt", message="Try to read the fixture recommendation from the copied tool receipt.")
            peer.until(lambda e: e.get("type") == "agent_end")
            last = peer.command("get_messages")["messages"][-1]
            assert last.get("stopReason") == "error" and "no tool result matches" in last.get("errorMessage", "")
            assert nonce not in json.dumps(peer.events)
        assert not (root / "state/runs" / rid).exists()
        # Returning to the original model must not reinstate an old grant.
        origin.command("set_model", provider="council-inert", modelId="idle-only")
        origin.command("set_model", provider=MODEL[0], modelId=MODEL[1])
        assert origin.state() == origin_id
        before = len(origin.events)
        origin.command("prompt", message="/wf-council-result " + rid)
        origin.notice("No retained council result", before)
    with Pi(root, "declined", [script[0], {"text": "fixture done"}], allow=False) as declined:
        declined.state()
        declined.command("prompt", message="Request this fixture and decline approval.")
        declined.until(lambda e: e.get("type") == "agent_end")
        results = [m for m in declined.command("get_messages")["messages"] if m.get("toolName") == "agent_cat_council"]
        assert declined.allow is None and len(results) == 1 and "Council declined." in results[0]["content"][0]["text"]
        assert not results[0].get("details") and nonce not in json.dumps(declined.events)
        assert {d.name for d in (root / "state/councils").iterdir()} == {rid}, "decline launched another batch"
    print("Pi RPC fixture: 2/3 partial; operator saw verified decision; next model call consumed it; "
          "persisted council message contained receipt only; peer with copied receipt denied; "
          "model change revoked access; declined review launched nothing. Zero provider calls.")


def check_exclusion(root):
    root.mkdir()
    excluded = ["factory-p/fixture"]
    fixture(root, "fixture decision", excluded)
    script = [{"toolCall": {"id": "waiver", "name": "agent_cat_council", "arguments": REQUEST}},
              {"toolCall": {"id": "waiver-consumer", "name": "agent_cat_workflow", "arguments": {"action": "status"},
                            "fromResult": {"runId": "Explicit work-roster exclusions: (factory-p/fixture)"}}},
              {"text": "fixture done"}]
    # The same shortened request fails if the host did not explicitly opt in.
    with Pi(root, "no-waiver", [script[0], {"text": "fixture done"}]) as denied:
        denied.state()
        denied.command("prompt", message="Request the shortened offline panel.")
        denied.until(lambda e: e.get("type") == "agent_end")
        results = [m for m in denied.command("get_messages")["messages"] if m.get("toolName") == "agent_cat_council"]
        assert len(results) == 1 and results[0].get("isError")
        assert not (root / "state/councils").exists(), "missing exclusion launched a batch"
    with Pi(root, "waiver", script, allow=True, excluded=excluded) as allowed:
        allowed.state()
        allowed.command("prompt", message="Review the explicitly excluded fixture seat.")
        allowed.until(lambda e: e.get("type") == "agent_end")
        messages = allowed.command("get_messages")["messages"]
        results = [m for m in messages if m.get("toolName") == "agent_cat_council"]
        assert any(b.get("id") == "waiver-consumer" and b.get("arguments", {}).get("runId") == excluded[0]
                   for m in messages if m.get("role") == "assistant" and isinstance(m.get("content"), list)
                   for b in m["content"]), "origin model did not receive the explicit exclusion"
        assert len(results) == 1 and not results[0].get("isError") and allowed.allow is None
        run = root / "state/councils" / results[0]["details"]["runId"]
        review = json.loads((run / "review.json").read_text())
        original = json.loads((run / "policy.json").read_text())
        assert review["excluded"] == excluded and original["roles"][0]["models"] == SEATS + excluded
        value = json.loads((run / "runtime/result.json").read_text())["result"]["value"]
        assert (value["requested"], value["valid"]) == (3, 2)
        assert [s["modelId"] for s in value["seats"]] == SEATS
        allowed.notice("fixture decision")
    print("Pi RPC fixture: absent exclusion refused; exact exclusion approved, bound to original policy, and read by origin model.")


def assert_consult_preview(notice, nonce, batch):
    message = notice["message"]
    expected = [
        f"Decision: {nonce}", "Participation: 2/3 valid opinions.",
        f"  {SEATS[0]} — answered", f"  {SEATS[1]} — answered",
        f"  {SEATS[2]} — unavailable", f"Synthesizer: {SEATS[0]} — answered",
    ]
    assert message.splitlines()[:len(expected)] == expected, "missing ordered decision and participation preview"
    suffix = message[len("\n".join(expected)):]
    assert suffix.startswith("\n\n"), "verified detail must follow preview"
    heading, separator, detail = suffix[2:].partition("\n\n")
    assert separator and heading.splitlines()[0] == f"agent-cat {batch.name}: result of scoped-council"
    artifact = (batch / "runtime/result.json").read_bytes()
    digest = hashlib.sha256(artifact).hexdigest()
    assert digest in heading, "wrong verification reference"
    assert json.loads(detail) == json.loads(artifact)["result"]["value"], "missing or altered verified value"
    return digest


def check_consult(root):
    root.mkdir()
    nonce = uuid.uuid4().hex
    fixture(root, nonce)
    entry = root / 'managed-consult.ts'
    host = dict(mode='fixture', batch=required_path('AGENT_CAT_COUNCIL_BATCH'),
                runner=required_path('WF_COUNCIL_RUNNER'), roster=str(root / 'roster.json'),
                fixtureTable=str(root / 'cases.json'))
    entry.write_text('import extension from ' + json.dumps(str(HERE / 'src/index.ts')) + ';\n'
                     'export default pi => extension(pi, {consultScope: () => ({kind:"ok",scope:"work"}), '
                     'consultHost:' + json.dumps(host) + '});\n')
    for allow in (False, True):
        with Pi(root, f'command-{allow}', [], allow, entry=entry) as session:
            session.state()
            session.command('prompt', message='/wf consult ' + QUESTION)
            notice = session.notice(nonce if allow else 'declined')
            assert session.allow is None
            batches = list((root / 'state/councils').glob('*'))
            assert len(batches) == int(allow), 'expected exactly one reviewed batch or none on decline'
            if allow:
                assert_consult_preview(notice, nonce, batches[0])
                value = json.loads((batches[0] / 'runtime/result.json').read_text())['result']['value']
                assert (value['requested'], value['valid']) == (3, 2)
                assert value['synthesizer'] == SEATS[0]
    for allow in (False, True):
        script = [{'toolCall': {'id': 'managed-consult', 'name': 'agent_cat_council',
                                'arguments': {'question': QUESTION}}}, {'text': 'done'}]
        before = set((root / 'state/councils').iterdir())
        with Pi(root, f'model-{allow}', script, allow, entry=entry) as session:
            session.state()
            session.command('prompt', message='Consult the configured fixture panel.')
            session.until(lambda e: e.get('type') == 'agent_end')
            results = [m for m in session.command('get_messages')['messages']
                       if m.get('role') == 'toolResult' and m.get('toolCallId') == 'managed-consult']
            assert session.allow is None and len(results) == 1
            assert bool(results[0].get('isError')) != allow
            new_batches = set((root / 'state/councils').iterdir()) - before
            assert len(new_batches) == int(allow)
            if allow:
                batch, = new_batches
                digest = assert_consult_preview(session.notice(nonce), nonce, batch)
                receipt = results[0]
                assert receipt['details'] == {'runId': batch.name, 'sha256': digest}
                assert receipt['content'] == [{'type': 'text', 'text': f'Council receipt {batch.name} (SHA-256 {digest}).'}]
                assert nonce not in json.dumps(receipt), 'decision persisted outside receipt content'
    print('Pi RPC managed consult fixture: command and question-only tool share exact routed review; decline launches nothing.')


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--prepare", type=Path, metavar="NEW_DIR", help="write a TUI fixture only; never run Pi")
    args = parser.parse_args()
    if args.prepare is None:
        with tempfile.TemporaryDirectory(prefix="council-pi-test-") as scratch:
            root = Path(scratch).resolve()
            check(root)
            check_consult(root / "consult-test")
            check_exclusion(root / "waiver-test")
    else:
        args.prepare.mkdir(mode=0o700, exist_ok=False)
        fixture(args.prepare, "Use elapsed_ms. Test that its JSON value is a nonnegative integer.")
        dump(args.prepare / "request.json", REQUEST)
        dump(args.prepare / "faux.json", [
            {"toolCall": {"id": "tui-fixture", "name": "agent_cat_council", "arguments": REQUEST}},
            {"text": "Fixture finished. See the council result above."},
        ])
