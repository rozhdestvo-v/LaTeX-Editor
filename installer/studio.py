"""LaTeX Studio setup and launcher. All system work runs off the Tk thread."""
import queue
import threading
import tkinter as tk
import webbrowser
from tkinter import ttk, messagebox, filedialog

import components as docker
import editor

BG, PANEL, BORDER = "#181a1f", "#202228", "#393c45"
TEXT, MUTED, ACCENT, LIGHT = "#e9e9ed", "#adb1bd", "#4f62c8", "#b7c5ff"
FONT = "Segoe UI" if docker.WIN else "Helvetica" if docker.MAC else "DejaVu Sans"


def label(parent, text, size=11, color=TEXT, bold=False, **options):
    return tk.Label(parent, text=text, font=(FONT, size, "bold" if bold else "normal"),
                    fg=color, bg=parent["bg"], anchor="w", justify="left", **options)


class Studio:
    def __init__(self):
        self.window = tk.Tk()
        self.window.title("LaTeX Studio")
        self.window.configure(bg=BG)
        self.window.resizable(False, False)
        self.events = queue.Queue()
        self.busy = False
        editor.set_root(editor.preferred_root())
        self.launch = (editor.SOURCE == editor.PROGRAM and editor.trusted_root(editor.ROOT)
                       and (editor.ROOT / "docker-compose.yml").is_file())
        style = ttk.Style()
        style.theme_use("clam")
        for name, color, hover in [("TButton", PANEL, "#30333c"), ("Primary.TButton", ACCENT, "#6075db")]:
            style.configure(name, background=color, foreground="white", padding=(16, 10),
                            font=(FONT, 10, "bold"), borderwidth=0, focuscolor=LIGHT)
            style.map(name, background=[("disabled", BORDER), ("active", hover)],
                      foreground=[("disabled", MUTED)])
        style.configure("Horizontal.TProgressbar", background=ACCENT, troughcolor=BORDER,
                        borderwidth=0, lightcolor=ACCENT, darkcolor=ACCENT)
        header = tk.Frame(self.window, bg=PANEL, padx=26, pady=14)
        header.pack(fill="x")
        mark = label(header, " Σ ", 16, "white", True)
        mark.configure(bg=ACCENT)
        mark.pack(side="left", padx=(0, 9))
        label(header, "LaTeX", 15, TEXT, True).pack(side="left")
        label(header, "Studio", 15, MUTED).pack(side="left")
        label(header, "Запуск" if self.launch else "Установка", 10, LIGHT).pack(side="right")
        body = tk.Frame(self.window, bg=BG, padx=30, pady=24)
        body.pack(fill="both")
        self.title = label(body, "Проверка системы", 19, TEXT, True)
        self.title.pack(fill="x")
        self.description = label(body, "", 10, MUTED, wraplength=560, height=3)
        self.description.pack(fill="x", pady=(3, 14))
        self.rows = {}
        for name in ["Docker", "Docker Compose", "Контейнеры Linux", "LaTeX Studio"]:
            row = tk.Frame(body, bg=PANEL, padx=16, pady=11)
            row.pack(fill="x", pady=(0, 1))
            label(row, name, 11, TEXT, True).pack(side="left")
            self.rows[name] = label(row, "Ожидание", 10, MUTED)
            self.rows[name].pack(side="right")
        if not self.launch:
            location = tk.Frame(body, bg=PANEL, padx=16, pady=11)
            location.pack(fill="x", pady=(10, 0))
            self.browse = ttk.Button(location, text="Обзор…", command=self.choose_directory)
            self.browse.pack(side="right")
            label(location, "Папка установки", 10, TEXT, True).pack(fill="x")
            self.path_label = label(location, str(editor.ROOT), 10, MUTED, wraplength=420)
            self.path_label.pack(fill="x")
        self.bar = ttk.Progressbar(body, mode="indeterminate", length=560)
        self.bar.pack(fill="x", pady=(20, 6), ipady=0)
        self.note = label(body, "", 10, LIGHT, wraplength=560, height=3)
        self.note.pack(fill="x", pady=(0, 14))
        buttons = tk.Frame(body, bg=BG)
        buttons.pack(fill="x")
        self.next = ttk.Button(buttons, style="Primary.TButton")
        self.next.pack(side="right")
        self.back = ttk.Button(buttons)
        self.back.pack(side="right", padx=10)
        self.window.protocol("WM_DELETE_WINDOW", self.close)
        self.window.after(80, self.poll)
        self.check()
        self.window.mainloop()

    def close(self):
        if not self.busy or messagebox.askyesno("Выйти?", "Запущенные системные процессы могут продолжить работу. Закрыть окно?"):
            self.window.destroy()

    def actions(self, primary, command, secondary="Закрыть", other=None):
        self.next.configure(text=primary, command=command, state="normal")
        self.back.configure(text=secondary, command=other or self.close, state="normal")
        self.next.focus_set()

    def choose_directory(self):
        directory = editor.ROOT if editor.ROOT.is_dir() else editor.ROOT.parent
        selected = filedialog.askdirectory(parent=self.window, title="Папка установки LaTeX Studio",
                                           initialdir=directory, mustexist=False)
        if not selected:
            return
        try:
            editor.validate_root(selected)
            editor.set_root(selected)
        except (OSError, RuntimeError) as error:
            messagebox.showerror("Папка установки", str(error), parent=self.window)
            return
        self.path_label.configure(text=str(editor.ROOT))

    def work(self, job, done):
        self.busy = True
        self.bar.start(14)
        self.next.configure(state="disabled", text="Подождите…")
        self.back.configure(state="disabled", text="")
        if not self.launch:
            self.browse.configure(state="disabled")

        def worker():
            try:
                self.events.put((done, job()))
            except docker.AccessRequired:
                self.events.put((self.access, None))
            except Exception as error:
                self.events.put((self.failed, error))
        threading.Thread(target=worker, daemon=True).start()

    def report(self, message):
        self.events.put((None, message))

    def poll(self):
        while not self.events.empty():
            callback, value = self.events.get()
            if callback is None:
                self.note.configure(text=value)
            elif callback == self.docker_ready:
                callback(value)
            else:
                self.busy = False
                self.bar.stop()
                if not self.launch:
                    self.browse.configure(state="normal")
                callback(value)
        self.window.after(80, self.poll)

    def check(self):
        self.title.configure(text="Проверка системы")
        self.note.configure(text="Проверяем Docker и доступ к контейнерам…", fg=LIGHT)
        def detect():
            status = docker.inspect()
            return status, not status[0] and docker.needs_wsl()
        self.work(detect, self.checked)

    def checked(self, result):
        status, wsl = result
        cli, compose, active = status
        for row, value, missing in zip(self.rows.values(), [cli, compose, active],
                                       ["Не найден", "Нужна версия 2+", "Не запущены"]):
            row.configure(text="Готово" if value else missing, fg="#92d7b3" if value else "#e4b66c")
        self.title.configure(text="Всё готово к установке" if all(status) else "Подготовка системы")
        self.description.configure(text="При первой сборке потребуются интернет и несколько гигабайт на диске. Node.js и TeX Live установятся внутри Docker.")
        self.note.configure(text="Документы находятся в каталоге projects внутри папки приложения.")
        if wsl:
            self.note.configure(text="Для Docker Desktop нужна WSL 2. Установить её без дистрибутива Linux? Может понадобиться перезагрузка.")
            self.actions("Установить WSL", lambda: self.work(docker.install_wsl, self.restart), "Проверить снова", self.check)
        elif self.launch and cli and compose:
            self.install(status)
        elif not cli or not compose:
            self.note.configure(text="Будут установлены Docker и Compose. Система может запросить права администратора.")
            self.actions("Установить компоненты", lambda: self.install(status), "Проверить снова", self.check)
        else:
            self.actions("Установить LaTeX Studio" if active else "Запустить Docker и установить",
                         lambda: self.install(status))

    def access(self, _):
        self.title.configure(text="Доступ к Docker")
        self.description.configure(text="Добавить вашу учётную запись в группу docker? Это даст ей права уровня root. Изменения вступят в силу при следующем входе.")
        self.note.configure(text="Можно закрыть установщик и самостоятельно настроить Docker в режиме rootless.")
        self.actions("Добавить в группу", lambda: self.work(docker.grant_access, self.restart))

    def restart(self, _):
        self.title.configure(text="Завершите настройку")
        self.description.configure(text="Перезагрузите компьютер и снова откройте установщик." if docker.WIN
                                   else "Выйдите из системы, войдите снова и откройте установщик.")
        self.note.configure(text="")
        self.actions("Проверить снова", self.check)

    def docker_ready(self, _):
        for name in ("Docker", "Docker Compose", "Контейнеры Linux"):
            self.rows[name].configure(text="Готово", fg="#92d7b3")

    def install(self, status):
        self.title.configure(text="Запуск редактора" if self.launch else "Установка LaTeX Studio")
        self.note.configure(text="Подготовка Docker…")
        def job():
            if not self.launch:
                editor.validate_root(editor.ROOT)
            cli = docker.prepare(status, self.report)
            self.events.put((self.docker_ready, None))
            editor.start(cli, self.report, not self.launch)
        self.work(job, self.finished)

    def finished(self, _):
        if self.launch:
            return self.open_editor()
        self.browse.configure(state="disabled")
        for row in self.rows.values():
            row.configure(text="Готово", fg="#92d7b3")
        self.bar.configure(mode="determinate", value=100)
        self.title.configure(text="LaTeX Studio установлена")
        self.description.configure(text="Создать ярлык на рабочем столе? Он запустит Docker и откроет редактор в браузере.")
        self.note.configure(text=f"{editor.url()}\n{editor.PROGRAM}")
        self.actions("Создать ярлык", self.shortcut, "Только открыть", self.open_editor)

    def shortcut(self):
        try:
            editor.shortcut()
        except Exception as error:
            self.show_details("Не удалось создать ярлык", error)
            return
        self.description.configure(text="Ярлык создан. Редактор готов к работе.")
        self.actions("Открыть редактор", self.open_editor)

    def open_editor(self):
        if webbrowser.open(editor.url()):
            self.window.destroy()
        else:
            messagebox.showinfo("Откройте в браузере", editor.url())

    def show_details(self, title, error):
        details = getattr(error, "details", str(error))
        dialog = tk.Toplevel(self.window)
        dialog.title(title)
        dialog.transient(self.window)
        frame = tk.Frame(dialog)
        frame.pack(fill="both", expand=True, padx=12, pady=12)
        scrollbar = ttk.Scrollbar(frame)
        scrollbar.pack(side="right", fill="y")
        output = tk.Text(frame, wrap="word", width=76, height=20, yscrollcommand=scrollbar.set)
        output.pack(side="left", fill="both", expand=True)
        scrollbar.configure(command=output.yview)
        output.insert("1.0", str(error) + "\n\n" + details if details != str(error) else details)
        output.configure(state="disabled")
        ttk.Button(dialog, text="Закрыть", command=dialog.destroy).pack(pady=(0, 12))

    def failed(self, error):
        self.title.configure(text="Не удалось продолжить")
        if isinstance(error, (docker.SetupError, RuntimeError)):
            message = str(error)
        elif isinstance(error, PermissionError):
            message = "Отказано в доступе к файлам. Проверьте права на папку приложения."
        elif isinstance(error, OSError):
            message = "Не удалось прочитать или сохранить файлы приложения. Проверьте доступ и свободное место."
        else:
            message = "Произошла ошибка установки. Откройте подробности для диагностики и повторите попытку."
        self.note.configure(text="Откройте подробности, чтобы увидеть техническую информацию.", fg="#f38b91")
        self.description.configure(text=message, height=4)
        self.actions("Проверить снова", self.check, "Подробности",
                     lambda: self.show_details("Ошибка LaTeX Studio", error))


if __name__ == "__main__":
    Studio()
