import { createContext, useContext } from 'react'

export type Language = 'en' | 'ru'
export const initialLanguage = (): Language => {
  const saved = localStorage.getItem('latex.language')
  return saved === 'en' || saved === 'ru' ? saved : navigator.language.startsWith('ru') ? 'ru' : 'en'
}
export const LanguageContext = createContext<Language>('en')
export const ru: Record<string, string> = {
  'Import from Overleaf (ZIP)': 'Импорт из Overleaf (ZIP)', 'Export to folder…': 'Экспорт в папку…',
  'Download project (ZIP)': 'Скачать проект (ZIP)', 'Resize problems and logs': 'Изменить высоту панели проблем и журналов',
  'Exporting…': 'Экспорт…', 'Saved to folder': 'Сохранено в папку',
  'Insert': 'Вставить', 'Replace with': 'Заменить на',
  'Check forced line breaks and rephrase short lines to reduce uneven spacing.': 'Проверьте принудительные переносы строк. Попробуйте переформулировать текст, чтобы уменьшить пробелы между словами.',
  'Look for long words, URLs or formulas that extend into the margin.': 'Проверьте, не выходят ли длинные слова, ссылки или формулы за границу строки.',
  'Check the command spelling and required packages.': 'Проверьте написание команды и подключённые пакеты.',
  'Check matching environments and required packages.': 'Проверьте парность окружений и подключённые пакеты.',
  'Check math delimiters and escape literal underscores.': 'Проверьте границы формулы и экранируйте подчёркивания в тексте.',
  'Check the braces before this line.': 'Проверьте фигурные скобки перед этой строкой.',
  'Check the citation key or label.': 'Проверьте ключ цитирования или метку ссылки.',
  'Blank': 'Пустой', 'Start with a minimal LaTeX document.': 'Минимальный документ LaTeX.',
  'Edit template': 'Редактировать шаблон', 'New template': 'Новый шаблон', 'Template name': 'Название шаблона', 'Template file': 'Файл шаблона', 'Remove file': 'Удалить файл',
  'Description': 'Описание',
  'Article': 'Статья', 'Academic papers and short documents.': 'Научные статьи и короткие документы.',
  'Report': 'Отчёт', 'Chapters, sections and longer documents.': 'Главы, разделы и объёмные документы.',
  'Presentation': 'Презентация', 'Slide decks with Beamer.': 'Слайды с помощью Beamer.',
  'Russian document': 'Документ на русском', 'Cyrillic and XeLaTeX configuration.': 'Кириллица и настройка XeLaTeX.',
  'Thesis': 'Диссертация', 'Structure for a dissertation or thesis.': 'Структура выпускной работы или диссертации.',
  'Projects': 'Проекты', 'YOUR PROJECTS': 'ВАШИ ПРОЕКТЫ', 'Switch project': 'Сменить проект', 
  'New project': 'Новый проект', 'Saving…': 'Сохранение…', 'Unsaved changes': 'Есть изменения', 'Saved locally': 'Сохранено локально',
  'Compiler': 'Компилятор', 'Last compiler': 'Последний компилятор', 'Diagnostics': 'Диагностика', 'No diagnostics': 'Нет замечаний', 'Compile (Ctrl/Cmd + Enter)': 'Компиляция (Ctrl/Cmd + Enter)', 'Compiling…': 'Компиляция…', 'Compile': 'Компилировать',
  'Project settings': 'Настройки проекта', 'Main document': 'Главный документ', 'Auto compile': 'Автокомпиляция', 'Manual compile': 'Ручная сборка',
  'Compile from scratch': 'Компилировать с нуля', 'Compile (Ctrl/Cmd + Enter; Shift for full rebuild)': 'Компиляция (Ctrl/Cmd + Enter; Shift — сборка с нуля)',
  'Rename project': 'Переименовать проект', 'Delete this project and all its files?': 'Удалить проект и все его файлы?', 'Delete project': 'Удалить проект',
  'Use dark theme': 'Тёмная тема', 'Use light theme': 'Светлая тема', 'Interface language': 'Язык интерфейса',
  'Collapse explorer': 'Свернуть проводник', 'Expand explorer': 'Развернуть проводник', 'Explorer': 'Проводник', 'More file actions': 'Действия с файлами', 'FILES': 'ФАЙЛЫ', 'New file': 'Новый файл',
  'New folder': 'Новая папка', 'Upload files': 'Загрузить файлы', 'No files yet': 'Пока нет файлов', 'Auto': 'Авто', 'Manual': 'Вручную',
  'Resize file explorer': 'Изменить ширину проводника', 'Resize editor and preview': 'Изменить ширину редактора и просмотра',
  'Close tab': 'Закрыть вкладку', 'Source editor': 'Редактор исходного кода', 'Download file': 'Скачать файл', 'Select a file to begin editing': 'Выберите файл для редактирования',
  'Problems & logs': 'Проблемы и журналы', 'Problems': 'Проблемы', 'Output': 'Журнал', 'No compilation output.': 'Журнал компиляции пуст.',
  'Download full log': 'Скачать полный журнал', 'Showing the end of the log. Download the full log for all output.': 'Показан конец журнала. Полный вывод можно скачать.',
  'No problems': 'Нет проблем', 'Compile to check for problems.': 'Скомпилируйте документ для проверки.',
  'Your LaTeX workspace': 'Рабочая область LaTeX', 'Create a project and start writing.': 'Создайте проект и начните писать.',
  'Local workspace': 'Локальная рабочая область', 'Compilation successful': 'Компиляция успешна', 'Compilation failed': 'Ошибка компиляции', 'Ready': 'Готово',
  'Compilation successful (cached)': 'Компиляция успешна (кеш)',
  'Rename': 'Переименовать', 'Move to…': 'Переместить…', 'Move': 'Переместить', 'Set as main document': 'Сделать главным документом', 'Delete': 'Удалить', 'Replace': 'Заменить',
  'Close': 'Закрыть', 'Project name': 'Название проекта', 'My document': 'Мой документ', 'Template': 'Шаблон', 'Cancel': 'Отмена', 'Create project': 'Создать проект', 'Save': 'Сохранить', 'Dismiss error': 'Закрыть сообщение',
  'PDF preview': 'Предпросмотр PDF', 'Previous page': 'Предыдущая страница', 'Current PDF page': 'Текущая страница PDF', 'Next page': 'Следующая страница',
  'Zoom out': 'Уменьшить', 'Zoom in': 'Увеличить', 'Fit to width': 'По ширине', 'Download PDF': 'Скачать PDF',
  'Rendering preview…': 'Загрузка предпросмотра…', 'No PDF yet': 'PDF ещё нет', 'Compile your project to preview the document.': 'Скомпилируйте проект, чтобы увидеть документ.',
  'PDF page': 'Страница PDF', 'Unable to render page': 'Не удалось отобразить страницу', 'Unable to load PDF': 'Не удалось загрузить PDF', 'Source code editor': 'Редактор исходного кода',
  'A file with that name already exists.': 'Файл с таким именем уже существует.', 'Failed to fetch': 'Не удалось подключиться к серверу',
  'Find': 'Найти', 'next': 'далее', 'previous': 'назад', 'all': 'все', 'match case': 'учёт регистра', 'regexp': 'рег. выражение', 'by word': 'целые слова',
  'replace': 'заменить', 'replace all': 'заменить все', 'close': 'закрыть', 'Go to line': 'Перейти к строке', 'go': 'перейти',
  'replaced match on line $': 'заменено совпадение в строке $', 'replaced $ matches': 'заменено совпадений: $', 'current match': 'текущее совпадение', 'on line': 'в строке',
  'Toggle replace': 'Показать замену', 'Invalid regular expression': 'Неверное регулярное выражение',
  'Search project': 'Поиск по проекту', 'Search project (Ctrl/Cmd + Shift + F)': 'Поиск по проекту (Ctrl/Cmd + Shift + F)',
  'Matches': 'Совпадений', 'Files': 'Файлов', 'Showing first 500 matches': 'Первые 500 совпадений',
  'No matches': 'Совпадений нет', 'Searching…': 'Поиск…', 'Find in project files': 'Поиск в файлах проекта', 'Loading files…': 'Загрузка файлов…',
  'Search timed out': 'Превышено время поиска', 'Unable to search': 'Не удалось выполнить поиск',
  'Document outline': 'Структура документа', 'No sections found': 'Разделов нет',
  'Folded lines': 'Свёрнуты строки', 'Unfolded lines': 'Развёрнуты строки', 'to': 'по', 'folded code': 'свёрнутый код', 'unfold': 'развернуть',
  'environment': 'окружение', 'fraction': 'дробь', 'section': 'раздел', 'Completions': 'Подсказки', 'Control character': 'Управляющий символ', 'Fold line': 'Свернуть строку', 'Unfold line': 'Развернуть строку',
}
const enErrors: Record<string, string> = {
  'Экспорт прерван. В созданной папке могут быть не все файлы.': 'Export interrupted. The new folder may be incomplete.',
  'Некорректный ZIP-архив': 'Invalid ZIP archive', 'Превышен лимит ZIP-архива': 'ZIP archive exceeds the allowed size or entry limit',
  'Некорректный путь': 'Invalid path', 'Недопустимый тип файла': 'Invalid file type', 'Недопустимое имя главного файла': 'Invalid main file name',
  'Некорректные настройки': 'Invalid settings', 'Проект не найден': 'Project not found', 'Повреждены настройки проекта': 'Project settings are corrupted',
  'Ошибка чтения проекта': 'Unable to read project', 'Такое имя уже занято': 'That name is already in use', 'Недопустимое имя проекта': 'Invalid project name',
  'Неизвестный шаблон': 'Unknown template', 'Главный файл не найден': 'Main file not found', 'Запрос с другого сайта запрещён': 'Cross-site request denied',
  'Некорректный шаблон': 'Invalid template', 'Некорректное название шаблона': 'Invalid template name',
  'Некорректное описание шаблона': 'Invalid template description',
  'Маршрут не найден': 'Route not found', 'Файл не найден': 'File not found', 'Файл слишком большой': 'File is too large',
  'Неизвестная кодировка файла': 'Unsupported file encoding',
  'Не удалось выполнить операцию': 'Unable to complete operation', 'Сборка уже выполняется': 'Compilation is already running',
}
export const translate = (language: Language, message: string): string => (language === 'ru' ? ru[message] : enErrors[message]) ?? message
export const useTranslate = () => {
  const language = useContext(LanguageContext)
  return (message: string) => translate(language, message)
}
