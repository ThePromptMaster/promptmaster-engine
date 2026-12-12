"""Share or hand off (the client's 6 Dec emails 11 and 12; L-484): the message for one version, and one send
through the person's own Gmail after their confirmed press."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from auth import AuthUser, require_user
from deps import get_client, get_composio
from main import app
from promptmaster import composio_mock_data
from promptmaster.share_message import Approval, build_share_prompt
from routers.share import as_html
from tests.conftest import TEST_USER_ID
from tests.test_connections_router import FakeComposio

client = TestClient(app)
SIGNED_IN = AuthUser(id=TEST_USER_ID, email="test@example.com", role="authenticated")

NOTICE = "Internal notice: for colleagues only\n\nThe Willow Room opens at 11:45 a.m. on Saturday."


def _prompt(**over):
    args = dict(
        purpose="deliver", project_title="Willow Room opening", version_label="Draft notice v4", version_text=NOTICE,
        recipient_name="Maya", sender_note="", question="", changes=[], approvals=[], pending=[], link="", received_label="",
    )
    args.update(over)
    return build_share_prompt(**args)


class TestPrompt:
    def test_states_no_approval_that_is_not_on_record(self):
        p = _prompt()
        assert "APPROVALS ON RECORD (state no other):\n- none. Do not say this version is approved." in p
        p = _prompt(approvals=[Approval(record="Draft notice v4", approval="I approve this notice for the door", by="you")])
        assert '- Draft notice v4: "I approve this notice for the door" — approved by you' in p
        assert "never that the sender approved sending it" in __import__("promptmaster.share_message", fromlist=["SYSTEM"]).SYSTEM

    def test_the_link_is_said_to_open_that_exact_version(self):
        p = _prompt(link="https://www.promptmasterv1.com/review/abc")
        assert "THE LINK, which always opens Draft notice v4 exactly, even after later versions: https://www.promptmasterv1.com/review/abc" in p
        assert "There is no link: do not mention one." in _prompt()

    def test_a_correction_names_what_they_have_and_what_changed(self):
        p = _prompt(purpose="correct", received_label="Draft notice v3, sent to Maya on 2026-12-06", changes=["Opening time: 9:00 a.m. → 11:45 a.m."])
        assert "WHAT THE RECIPIENT ALREADY HAS: Draft notice v3, sent to Maya on 2026-12-06" in p
        assert "WHAT CHANGED:\n- Opening time: 9:00 a.m. → 11:45 a.m." in p
        assert "Say which version to use now." in p

    def test_a_decision_carries_its_question_and_what_is_still_open(self):
        p = _prompt(purpose="decide", question="Do we open at 11:45 or noon?", pending=['Final handoff: "I approve this final handoff" — not given yet'])
        assert "THE QUESTION TO ASK: Do we open at 11:45 or noon?" in p
        assert 'NOT YET DECIDED (say each is still open if you mention it):\n- Final handoff: "I approve this final handoff" — not given yet' in p


class TestDraftRoute:
    def test_one_call_and_no_link_but_the_one_given(self, mock_client):
        mock_client.generate_json.return_value = ({"subject": "Willow Room notice v4", "body": "Hi Maya,\nHere it is: https://evil.example/x\nhttps://www.promptmasterv1.com/review/abc"}, {})
        app.dependency_overrides[get_client] = lambda: mock_client
        try:
            r = client.post("/api/share/draft", json={
                "purpose": "deliver", "version_label": "Draft notice v4", "version_text": NOTICE, "link": "https://www.promptmasterv1.com/review/abc",
            })
        finally:
            app.dependency_overrides.pop(get_client, None)
        assert r.status_code == 200
        body = r.json()["body"]
        assert "evil.example" not in body and "https://www.promptmasterv1.com/review/abc" in body
        assert mock_client.generate_json.await_count == 1


    def test_the_link_given_stays_when_its_token_has_capitals(self, mock_client):
        """Production, 8 Dec: a real review token has capitals, and the message said "[link removed]" where its own link was."""
        link = "https://www.promptmasterv1.com/review/Qm7xK2_bVt9-LpZ4"
        mock_client.generate_json.return_value = ({"subject": "Draft notice v2", "body": f"Hi John,\nThis link opens Draft notice v2 exactly:\n{link}"}, {})
        app.dependency_overrides[get_client] = lambda: mock_client
        try:
            r = client.post("/api/share/draft", json={"purpose": "deliver", "version_label": "Draft notice v2", "version_text": NOTICE, "link": link})
        finally:
            app.dependency_overrides.pop(get_client, None)
        assert r.status_code == 200
        body = r.json()["body"]
        assert link in body and "[link removed]" not in body

@pytest.fixture
def fake():
    stub = FakeComposio()
    app.dependency_overrides[get_composio] = lambda: stub
    yield stub
    app.dependency_overrides.pop(get_composio, None)


def _as(user: AuthUser):
    app.dependency_overrides[require_user] = lambda: user


def _back():
    app.dependency_overrides[require_user] = lambda: SIGNED_IN


SEND = {
    "to": "maya@example.com", "subject": "Willow Room notice v4", "body": "Hi Maya,\nThe notice: https://www.promptmasterv1.com/review/abc", "confirmed": True,
    "brief": ["Write the Willow Room opening notice."], "facts": [], "version_text": NOTICE,
}


class TestSendRoute:
    def test_sends_one_email_from_the_callers_own_gmail(self, fake):
        fake.add("acct_gmail", "gmail")
        r = client.post("/api/share/send", json=SEND)
        assert r.status_code == 200, r.text
        assert r.json()["sent_as"] == composio_mock_data.MOCK_GMAIL_ADDRESS
        tools = [args[0] for kind, args in fake.calls if kind == "execute"]
        assert tools == ["GMAIL_GET_PROFILE", "GMAIL_CREATE_EMAIL_DRAFT", "GMAIL_SEND_DRAFT"]
        draft = next(args[1] for kind, args in fake.calls if kind == "execute" and args[0] == "GMAIL_CREATE_EMAIL_DRAFT")
        assert draft["recipient_email"] == "maya@example.com" and draft["is_html"] is True
        assert '<a href="https://www.promptmasterv1.com/review/abc">' in draft["body"]

    def test_without_the_confirmed_press_nothing_is_sent(self, fake):
        fake.add("acct_gmail", "gmail")
        assert client.post("/api/share/send", json={**SEND, "confirmed": False}).status_code == 422
        assert client.post("/api/share/send", json={k: v for k, v in SEND.items() if k != "confirmed"}).status_code == 422
        assert not [c for c in fake.calls if c[0] == "execute"]

    def test_a_guest_and_the_worker_are_refused(self, fake):
        fake.add("acct_gmail", "gmail")
        try:
            _as(AuthUser(id=TEST_USER_ID, email=None, role="authenticated", is_anonymous=True))
            assert client.post("/api/share/send", json=SEND).status_code == 403
            _as(AuthUser(id=TEST_USER_ID, email=None, role="worker"))
            assert client.post("/api/share/send", json=SEND).status_code == 403
        finally:
            _back()
        assert not [c for c in fake.calls if c[0] == "execute"]

    def test_no_gmail_of_ones_own_sends_nothing(self, fake):
        fake.fail_tools.add("GMAIL_GET_PROFILE")
        r = client.post("/api/share/send", json=SEND)
        assert r.status_code == 409
        assert "Connect Gmail" in r.json()["detail"]

    def test_what_the_brief_forbids_is_refused_before_any_mailbox_is_touched(self, fake):
        """L-521, Silver Alder: "Authorized to send stays No … do not send, share, or contact anyone"."""
        fake.add("acct_gmail", "gmail")
        brief = ["Keep all records internal, do not send, share, or contact anyone. Authorized to send stays No."]
        r = client.post("/api/share/send", json={**SEND, "brief": brief})
        assert r.status_code == 403
        assert "do not send, share, or contact anyone" in r.json()["detail"]
        r = client.post("/api/share/send", json={**SEND, "version_text": "# DRAFT — DO NOT SEND\n\nHi"})
        assert r.status_code == 403 and "DRAFT — DO NOT SEND" in r.json()["detail"]
        assert not [c for c in fake.calls if c[0] == "execute"]
        # A later fact that allows it is the newest word.
        r = client.post("/api/share/send", json={**SEND, "brief": brief, "facts": ["Authorized to send: Yes"]})
        assert r.status_code == 200, r.text

    def test_a_request_without_the_brief_is_refused(self, fake):
        fake.add("acct_gmail", "gmail")
        assert client.post("/api/share/send", json={k: v for k, v in SEND.items() if k != "brief"}).status_code == 422
        assert not [c for c in fake.calls if c[0] == "execute"]

    def test_one_address_only_and_the_kill_switch(self, fake, monkeypatch):
        fake.add("acct_gmail", "gmail")
        assert client.post("/api/share/send", json={**SEND, "to": "a@example.com, b@example.com"}).status_code == 422
        monkeypatch.setenv("OUTREACH_SENDING", "off")
        assert client.post("/api/share/send", json=SEND).status_code == 503


def test_the_body_is_escaped_and_keeps_its_lines():
    assert as_html("<b>Hi</b>\nSee https://x.example/a.") == '&lt;b&gt;Hi&lt;/b&gt;<br>See <a href="https://x.example/a">https://x.example/a</a>.'
