# Проверка локальных ссылок в документации

Скрипт scripts/check_markdown_links.py проверяет относительные и root-relative
ссылки в Markdown, reference links, Markdown images и HTML href.

Проверка выполняется локально, не обращается к внешним URL и не изменяет файлы:

    python3 scripts/check_markdown_links.py
    python3 -m unittest tests.test_markdown_links

Проверяются существование целевых файлов и якоря в Markdown/HTML-документах.
Внешние ссылки, query-параметры, якоря в бинарных файлах и содержимое fenced
code blocks не проверяются. Для ссылок на каталог используется README.md,
затем index.md.

Python CI запускает tests/test_*.py; тестовый модуль вызывает проверку всего
репозитория, поэтому локальные битые ссылки блокируют CI. Внешняя доступность
сайтов не влияет на обычный CI.
