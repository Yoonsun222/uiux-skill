import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase

from backend.run import Workspace, lock_database
from backend.team_server import authority, configure


class TeamServerTest(TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.args = SimpleNamespace(team_config=self.root / "team.json", demo=False,
                                    allow_export=False, backup_hour=18)
        self.config = dict(host="Team.example.internal", bind="192.168.1.2",
                           cert="cert.pem", key="private.key", db="team.sqlite3")

    def load(self, **overrides):
        self.args.team_config.write_text(json.dumps(dict(self.config, **overrides)), encoding="utf8")
        configure(self.args)
        return authority(self.args)

    def test_config_relative_to_file_and_exact_origin(self):
        self.assertEqual(self.load(), "team.example.internal:8443")
        self.assertEqual(self.args.db, self.root.resolve() / "team.sqlite3")
        self.assertEqual(self.load(port=443), "team.example.internal")

    def test_no_wildcard_public_or_invalid_settings(self):
        for bad in (dict(bind="0.0.0.0"), dict(bind="203.0.113.1"), dict(host="example.org/extra"),
                    dict(port=0), dict(port=True), dict(key=""), dict(typo="bad")):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                self.load(**bad)

    def test_no_remote_first_admin(self):
        host = self.load()
        with self.assertRaisesRegex(ValueError,"관리자"):
            Workspace(self.args.db,self.args,host)

    def test_restart_releases_database_lock(self):
        self.load()
        with lock_database(self.args.db):
            with self.assertRaises(ValueError):
                lock_database(self.args.db)
        with lock_database(self.args.db):
            pass

    def test_password_change_during_login_cannot_issue_stale_session(self):
        from backend.admin.accounts import Accounts, password_hash
        from backend.database.connection import connect
        db = connect(":memory:")
        self.addCleanup(db.close)
        accounts = Accounts(db)
        data = dict(login="root",password="temporary-test-password")
        accounts.manage(None,dict(data,action="setup",name="Admin"))
        digest = password_hash(data["password"],accounts.login_salt(data))
        accounts.manage(dict(id=1,name="Admin"),dict(action="password",
                        current=data["password"],password="updated-test-password"))
        with self.assertRaises(ValueError):
            accounts.login(data,computed=digest)
        self.assertFalse(accounts.sessions)
