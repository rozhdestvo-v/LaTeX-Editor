const header = String.raw`\usepackage{amsmath,amssymb}
\usepackage{graphicx}
`
const russian = String.raw`\usepackage{fontspec}
\IfFontExistsTF{DejaVu Serif}{\setmainfont{DejaVu Serif}}{\setmainfont{Times New Roman}}
\IfFontExistsTF{DejaVu Sans}{\setsansfont{DejaVu Sans}}{\setsansfont{Arial}}
\usepackage[english,russian]{babel}
`

export const templates = {
  blank: String.raw`\documentclass{article}
\begin{document}
Hello, world!
\end{document}
`,
  article: String.raw`\documentclass[12pt]{article}
${header}\title{My article}
\author{Author}
\begin{document}
\maketitle
\begin{abstract}
A short summary.
\end{abstract}
\section{Introduction}
The equation $a^2+b^2=c^2$ describes a right triangle.
\end{document}
`,
  report: String.raw`\documentclass[12pt]{report}
${header}\title{Report}
\author{Author}
\begin{document}
\maketitle
\tableofcontents
\chapter{Introduction}
\section{Objectives}
Describe the project here.
\chapter{Results}
\end{document}
`,
  beamer: String.raw`\documentclass{beamer}
\usetheme{Madrid}
\title{Presentation}
\author{Author}
\begin{document}
\frame{\titlepage}
\begin{frame}{First slide}
  \begin{itemize}
    \item Introduction
    \item Results
  \end{itemize}
\end{frame}
\end{document}
`,
  russian: String.raw`\documentclass[a4paper,12pt]{article}
\usepackage[margin=25mm]{geometry}
${russian}${header}\usepackage{tikz}
\usepackage{csquotes}
\usepackage[backend=biber]{biblatex}
\addbibresource{references.bib}
\title{Пример документа на русском языке}
\author{Автор}
\begin{document}
\maketitle
\section{Теорема Пифагора}
В прямоугольном треугольнике квадрат гипотенузы равен сумме квадратов катетов:
\[
  c^2 = a^2 + b^2.
\]
\begin{figure}[h]
  \centering
  \begin{tikzpicture}
    \draw[thick] (0,0) -- node[below] {$a$} (4,0)
      -- node[right] {$b$} (4,3) -- node[above left] {$c$} cycle;
    \draw (3.7,0) -- (3.7,0.3) -- (4,0.3);
  \end{tikzpicture}
  \caption{Прямоугольный треугольник}
\end{figure}

О наборе математических формул см. книгу Кнута~\cite{knuth}.
\printbibliography
\end{document}
`,
  thesis: String.raw`\documentclass[a4paper,14pt]{extreport}
${russian}${header}\usepackage[left=30mm,right=15mm,top=20mm,bottom=20mm]{geometry}
\usepackage{setspace}
\onehalfspacing
\title{Выпускная квалификационная работа}
\author{Имя Фамилия}
\begin{document}
\maketitle
\tableofcontents
\chapter*{Введение}
\addcontentsline{toc}{chapter}{Введение}
Цель работы и задачи исследования.
\chapter{Теоретические основы}
\section{Обзор литературы}
\chapter{Практическая часть}
\chapter*{Заключение}
\addcontentsline{toc}{chapter}{Заключение}
Основные результаты работы.
\end{document}
`,
}

export const bibliography = `@book{knuth,
  author = {Donald E. Knuth},
  title = {The TeXbook},
  year = {1984},
  publisher = {Addison-Wesley}
}
`
