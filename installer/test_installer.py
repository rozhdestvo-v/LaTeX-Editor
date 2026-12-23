import os
import subprocess
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

import components
import editor


class Components(unittest.TestCase):
    @patch("components.subprocess.run")
    def test_command_error_keeps_details_and_explains_port(self, run):
        raw = "driver failed programming external connectivity: Bind for 127.0.0.1:3001 failed: port is already allocated"
        run.return_value = subprocess.CompletedProcess([], 1, "", raw)
        with self.assertRaises(components.SetupError) as failure:
            components.run("docker", "compose", "up", failure="Не удалось запустить редактор.")
        self.assertIn("порт", str(failure.exception).lower())
        self.assertIn("повторите", str(failure.exception).lower())
        self.assertIn(raw, failure.exception.details)

    @patch("components.subprocess.run", side_effect=subprocess.TimeoutExpired("docker", 30))
    def test_timeout_is_in_russian(self, _):
        with self.assertRaises(components.SetupError) as failure:
            components.run("docker", failure="Проверка Docker.")
        self.assertIn("время", str(failure.exception).lower())
        self.assertIsNone(components.run("docker", check=False))

    @patch.dict(os.environ, {}, clear=True)
    @patch("components.docker_path", return_value="docker")
    @patch("components.run")
    def test_versions_and_readiness(self, run, _):
        for version, accepted in (("v1.29.2", None), ("v2.39.0", "v2.39.0"), ("5.7.0", "5.7.0")):
            run.side_effect = ["unix:///var/run/docker.sock", version, "linux"]
            self.assertEqual(components.inspect(), ("docker", accepted, True))

    @patch.dict(os.environ, {"DOCKER_HOST": "ssh://example.org"})
    @patch("components.docker_path", return_value="docker")
    @patch("components.run")
    def test_remote_context(self, run, _):
        with self.assertRaises(RuntimeError):
            components.inspect()
        run.assert_not_called()

    @patch("components.run")
    def test_ready_skips_install(self, run):
        self.assertEqual(components.prepare(("docker", "v2.20", True), print), "docker")
        run.assert_not_called()

    @patch.multiple(components, WIN=True, MAC=False, LINUX=False)
    @patch("components.shutil.which", return_value="winget")
    @patch("components.inspect", return_value=("docker", "v2.20", True))
    @patch("components.run")
    def test_windows_install_rechecks(self, run, inspect, _):
        self.assertEqual(components.prepare((None, None, False), lambda msg: None), "docker")
        self.assertIn("Docker.DockerDesktop", run.call_args.args)
        inspect.assert_called_once()

    @patch("components.run")
    def test_mac_detaches_unsigned_image_without_installing(self, run):
        run.side_effect = ["", "", RuntimeError("signature"), ""]
        with self.assertRaisesRegex(RuntimeError, "signature"):
            components.mac_install()
        self.assertEqual([c.args[0] for c in run.call_args_list], ["curl", "hdiutil", "codesign", "hdiutil"])
        self.assertEqual(run.call_args.args[1], "detach")

    @patch.multiple(components, WIN=False, MAC=False, LINUX=True)
    @patch("components.Path.exists", return_value=True)
    @patch("components.os.access", return_value=False)
    @patch("components.run")
    def test_linux_no_implicit_group_change(self, run, _access, _exists):
        with self.assertRaises(components.AccessRequired):
            components.prepare(("docker", "v2.20", False), lambda msg: None)
        run.assert_not_called()

    @patch("components.shutil.which", side_effect=lambda name: name == "apt-get")
    @patch("components.platform.freedesktop_os_release", return_value={"ID": "ubuntu"})
    def test_linux_missing_compose(self, _release, _which):
        with patch("components.run", return_value=None):
            self.assertEqual(components.linux_packages("docker", None),
                             ["apt-get", "install", "-y", "docker-compose-v2"])


class Editor(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        base = Path(temp.name).resolve()
        self.root = base / "app"
        self.source = base / "setup"
        self.source.write_bytes(b"exe")
        with zipfile.ZipFile(base / "editor.zip", "w") as archive:
            archive.write("docker-compose.yml")
        self.enterContext(patch.multiple(editor, ROOT=self.root, SOURCE=self.source,
                                        PROGRAM=self.root / "LaTeXStudio", PAYLOAD=base / "editor.zip",
                                        DEFAULT_ROOT=self.root, LOCATIONS=base / "locations.json",
                                        WIN=False, MAC=False, LINUX=False))

    @patch("editor.port_available", return_value=True)
    @patch("editor.run")
    def test_custom_directory_is_remembered_and_launches_from_it(self, run, _port):
        destination = self.root.parent / "My LaTeX's folder"
        with patch.multiple(editor, DEFAULT_ROOT=self.root / "default",
                            LOCATIONS=self.root.parent / "locations.json"):
            editor.set_root(destination)
            editor.start("docker", lambda msg: None, True)
            self.assertTrue((destination / "projects").is_dir())
            self.assertEqual(run.call_args.kwargs["cwd"], destination)
            self.assertEqual(editor.PROGRAM.parent, destination)
            self.assertEqual(editor.preferred_root(), destination)
            with patch.object(editor, "SOURCE", editor.PROGRAM):
                self.assertEqual(editor.preferred_root(), destination)
            with patch.object(editor, "SOURCE", self.root / "untrusted" / editor.PROGRAM.name):
                self.assertNotEqual(editor.SOURCE, editor.PROGRAM)
                self.assertEqual(editor.preferred_root(), destination)

    def test_unrelated_nonempty_directory_is_rejected(self):
        destination = self.root.parent / "other"
        destination.mkdir()
        config = destination / "docker-compose.yml"
        config.write_text("unrelated")
        with patch.multiple(editor, DEFAULT_ROOT=self.root / "default",
                            LOCATIONS=self.root / "locations.json"):
            with self.assertRaises(RuntimeError):
                editor.validate_root(destination)
        self.assertEqual(config.read_text(), "unrelated")

    @patch("editor.port_available", return_value=True)
    @patch("editor.run")
    def test_partial_default_install_can_retry(self, run, _port):
        self.root.mkdir()
        (self.root / "projects").mkdir()
        (self.root / ".fonts").mkdir()
        config = self.root / "docker-compose.yml"
        config.write_text(Path("docker-compose.yml").read_text().replace("local-latex-editor:latest", editor.IMAGE), encoding="utf-8")
        editor.start("docker", lambda msg: None, True)
        self.assertTrue(editor.PROGRAM.is_file())
        self.assertEqual(run.call_args.kwargs["cwd"], self.root)

    @patch("editor.port_available", side_effect=[False, True])
    @patch("editor.run")
    def test_conflicting_port_selects_and_persists_alternate(self, run, available):
        editor.start("docker", lambda msg: None, True)
        self.assertIn("127.0.0.1:3001:3000", (self.root / "docker-compose.yml").read_text())
        self.assertEqual(editor.url(), "http://127.0.0.1:3001/")
        available.side_effect = None
        available.return_value = True
        editor.start("docker", lambda msg: None, False)
        self.assertEqual(editor.url(), "http://127.0.0.1:3001/")
        available.assert_called_with("docker", 3001)

    @patch("editor.socket.create_connection")
    @patch("editor.run", return_value="127.0.0.1:3000->3000/tcp")
    def test_existing_installer_container_is_allowed(self, run, _connection):
        self.assertTrue(editor.port_available("docker", 3000))
        self.assertIn("label=com.docker.compose.project=latexstudio-installer", run.call_args.args)

    @patch("editor.socket.create_connection", side_effect=ConnectionRefusedError)
    @patch("editor.run")
    def test_free_port_does_not_require_docker_query(self, run, _connection):
        self.assertTrue(editor.port_available("docker", 3000))
        run.assert_not_called()

    @patch("editor.port_available")
    @patch("editor.run")
    def test_reinstall_preserves_documents_and_launcher_skips_build(self, run, _port):
        editor.start("docker", lambda msg: None, True)
        doc = self.root / "projects/thesis.tex"
        doc.write_bytes(b"work")
        editor.start("docker", lambda msg: None, True)
        self.assertEqual(doc.read_bytes(), b"work")
        self.assertEqual(editor.PROGRAM.read_bytes(), b"exe")
        self.assertIn(editor.IMAGE, (self.root / "docker-compose.yml").read_text())
        self.assertTrue((self.root / ".fonts").is_dir())
        run.reset_mock()
        editor.start("docker", lambda msg: None, False)
        self.assertEqual(run.call_count, 1)
        self.assertIn("--no-build", run.call_args.args)
        self.assertIn("--wait", run.call_args.args)

    @patch("editor.port_available")
    @patch("editor.run", side_effect=RuntimeError("build failed"))
    def test_build_failure(self, _, _port):
        with self.assertRaisesRegex(RuntimeError, "build failed"):
            editor.start("docker", lambda msg: None, True)
        self.assertFalse(editor.PROGRAM.exists())

    @patch("editor.shutil.which", return_value=None)
    def test_linux_shortcut(self, _):
        with patch.object(editor, "HOME", self.root.parent):
            editor.shortcut()
            editor.shortcut()
            link = self.root.parent / "Desktop/LaTeX Studio.desktop"
            command = str(editor.PROGRAM).replace("\\", "\\" * 4)
            self.assertIn(f'Exec="{command}"', link.read_text())
            link.write_text("existing shortcut")
            with self.assertRaises(FileExistsError):
                editor.shortcut()
            self.assertEqual(link.read_text(), "existing shortcut")
