# Usage

- [The screen](#the-screen)
- [Notebooks, sections and pages](#notebooks-sections-and-pages)
- [Boxes](#boxes)
- [Text](#text)
- [Code blocks](#code-blocks)
- [Diagrams](#diagrams)
- [Images](#images)
- [Search and find on page](#search-and-find-on-page)
- [Saving and other tabs](#saving-and-other-tabs)
- [Trash](#trash)
- [Backups and restore](#backups-and-restore)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Limits](#limits)

On a Mac, `Ctrl` in the shortcuts below is `⌘`, except in `Ctrl+Alt+N`, `Ctrl+Alt+]` and `Ctrl+Alt+[`, which are `⌃⌥N`, `⌃⌥]` and `⌃⌥[`. Tooltips in the app show the keys for the platform.

## The screen

- **Top bar:** the button that collapses the notebooks column to a rail (and back), the search bar (`Ctrl+E`), the save status, **Settings**, and, while a passcode is set, the account menu (**Sign out**, **Sign out everywhere**).
- **Navigation** on the left: the notebooks, then one panel with the sections of the open notebook and the pages of the open section. Each column is resized by dragging its right edge. `Ctrl+\` hides the whole navigation, and shows it again as it was; while it is hidden, the bar above the page shows the notebook and section.
- **The page** on the right: its title and date, the insert toolbar (**Code block**, **Diagram**, **Image**), the page menu (**Page options**, at the end of the bar above the page), and the boxes. With no page to show, the sheet says what is empty ("Networking has no pages yet", "Work has no sections yet", "No notebooks yet") and offers **New page**, **New section** or **New notebook**.

## Notebooks, sections and pages

A notebook holds sections, a section holds pages, and a page can have subpages, two levels deep below a top-level page. Selecting moves right along the columns: a notebook shows its sections, a section opens at the page last opened in it (in this browser).

- **Create:** **New notebook** at the foot of the notebooks column, **New section** and **New page** (the + in each column's head, or the button in an empty column). A new notebook or section is named in place; a new page opens with an empty title. `Ctrl+Alt+N` makes a new page right after the open one, at its level.
- **Rename:** **Rename** in the row's menu, or `F2` on the row. A page is also renamed by typing its title on the page. A rename made in another tab while you type a name keeps what you typed; the name saved last wins.
- **Colour:** notebooks and sections take one of the Fluent shared colours (**Colour** in the row's menu).
- **Row menu:** right-click a row, or its more button on hover, or `Shift+F10` (or the menu key) on the row. Notebooks and sections have **Rename**, **Colour** and **Delete**; pages have **Rename**, **Move to…** and **Delete**.
- **Page menu:** the open page's **Page options** button, at the right end of the bar above the page, works with the navigation hidden too. It has **Find on page** (`Ctrl+F`), **Move to…**, **Change date and time** and **Delete page**. While the page is in Trash, **Move to…** and **Delete page** are off, also when it goes to Trash from another tab while the menu is open. The menu closes when another page opens, or when the page is deleted for good.
- **Reorder:** drag a row, or press `Alt+Shift+Up` and `Alt+Shift+Down` on it. Notebooks reorder among notebooks, sections within their notebook, pages among their siblings.
- **Nest a page:** drag it a step right or left in the list, or press `Ctrl+Alt+]` (make it a subpage of the page above) and `Ctrl+Alt+[` (move it up a level) on the open page. A move that would go deeper than two levels is refused, and the snackbar says so. Subpages fold away under their page's twisty.
- **Move a page to another section:** drag it onto the section (resting on a notebook while dragging opens that notebook's sections), or use **Move to…** and pick a section in any notebook. It goes to the end of that section, with its subpages.
- **Delete** sends the item and everything under it to [Trash](#trash). The snackbar offers **Undo**. Deleted from its row's menu, focus goes to the next row in the list (or the one before, for the last).

The page list works as a tree from the keyboard: `Up` and `Down` move, `Home` and `End` go to the ends, `Right` opens a page's subpages (then goes to the first), `Left` folds them (or goes to the parent), `Enter` opens the page. The notebooks and sections lists move the same way with `Up`, `Down`, `Home` and `End`. Each list is one `Tab` stop: the row focused last, else the open one. The three columns are navigation landmarks ("Notebooks", "Sections", "Pages").

The first `Tab` stop on the screen is **Skip to page**, shown while it has focus; it goes past the top bar and the navigation to the open page's title. With the navigation hidden, the notebook and section names in the bar above the page show the navigation again.

### The page head

The title is edited in place and saves as you type. `Enter` and `Escape` leave it; it takes no line breaks. An empty title shows as "Untitled page". Under it is the page's date and time ("Fri 18 Dec 2026 · 09:41"), set when the page was made; click it, or use **Change date and time** in the page menu, to change it.

## Boxes

A page is a surface of boxes placed anywhere on it. Boxes have no border until hover or focus. A box being typed in shows a thin outline; when focus reached it from the keyboard (`Enter` on a selected box, `Tab`), it shows a 2 px ring in the primary colour instead, as the page title does.

### Creating a box

Click an empty spot on the page: a caret appears there. The box exists once you type or paste something; clicking away from an empty box leaves nothing behind, and a box emptied later is removed when it loses focus.

Dropping files on an empty spot makes a box there holding them: images, and draw.io files (`.drawio`, `.drawio.svg`, `.drawio.png`, `.xml`). The insert toolbar's **Code block**, **Diagram** and **Image** put the new block at the caret in the box being typed in, else in a new box in the middle of the view.

### Moving and sizing

Hovering a box shows its grip, a thin bar along its top. Drag the grip to move the box. Positions snap to an 8 px grid; hold `Alt` while dragging to place it freely, or turn **Snap to grid** off in Settings → Editor. With the **Ruled** page background, a box made or moved snaps so its lines of text sit on the rules (24 px apart); boxes placed before Ruled was chosen stay where they are. `Escape` during a drag puts the box back. Near the edge of the view the page scrolls along.

Drag the box's right edge to set its width (120 px at least), or select the box and press `Shift+Right` or `Shift+Left` to widen or narrow it by a grid step (8 px; 1 px with **Snap to grid** off). Height always follows the content. A box without a set width grows with its content up to 640 px and then wraps its text; a box that holds a code block or a diagram grows up to 1000 px, after which code scrolls sideways. A set width overrides both.

The page grows right and down to fit its boxes plus 400 px, and scrolls both ways. There is no zoom; use the browser's.

Boxes may overlap. The box being typed in is drawn on top; **Bring to front** and **Send to back** in the box's menu change the order.

### Selecting and deleting

Click a box's grip to select it; `Shift`+click adds more boxes. With no box being typed in:

- the arrow keys move the selected boxes one grid step (8 px); with the Ruled background, `Up` and `Down` move them a line (24 px);
- `Shift+Right` and `Shift+Left` widen and narrow them by 8 px (1 px with snapping off); presses in quick succession undo as one step, as arrow moves do;
- `Delete` or `Backspace` deletes them, with **Undo** in the snackbar;
- `Enter` puts the caret in the selected box;
- `Shift+F10` or the menu key opens its menu;
- `Escape` clears the selection.

The box menu (the button at the right end of the grip) has **Bring to front**, **Send to back** and **Delete box**.

For screen readers, each box is named by its first line of text (or "Code: …", "Diagram", "Image: ‹alt text›" when it starts with one of those), and a selected box is described as selected. When the selection changes, a status line reads the keys that act on it.

The snackbar's buttons can take focus while it shows. When it goes with focus on one of them, focus returns to where it was before (or to the page, if that is gone); a snackbar on its way out takes no focus and is not read.

### Undo

Inside a box, `Ctrl+Z` undoes text edits and `Ctrl+Shift+Z` or `Ctrl+Y` redoes them. With no box being typed in, the same keys undo and redo page operations: creating, moving, resizing, restacking and deleting boxes (the last 100). `Escape` leaves the box being typed in and keeps it selected.

## Text

A box holds rich text: paragraphs, headings (three levels), bulleted, numbered and check lists, quotes and dividers, with bold, italic, underline, strikethrough, inline code, highlight (five colours) and links.

**Markdown-style shortcuts**, as you type:

| Type | Gives |
|---|---|
| `# `, `## `, `### ` | Heading 1, 2, 3 |
| `- ` or `* ` | Bulleted list |
| `1. ` | Numbered list |
| `[] ` or `[ ] ` | Checklist |
| `> ` | Quote |
| `---` | Divider |
| `**text**` | Bold |
| `*text*` or `_text_` | Italic |
| `~~text~~` | Strikethrough |
| `` `text` `` | Inline code |
| ```` ``` ```` then `Enter` | Code block; its language is detected when code is pasted into it |
| ```` ```yaml ```` then `Enter` | Code block in that language |
| an address (`http://`, `https://`, `mailto:`, `www.`) then space or `Enter` | Link |

`Backspace` or `Ctrl+Z` straight after a shortcut undoes it and leaves the text as typed (`**bold**` comes back with its stars). An address links itself after a space, `Enter`, or at the start of a line made with `Shift+Enter`. None of them fire inside a code block or inline code.

**Format bar:** selecting text shows a floating toolbar above it: **Bold**, **Italic**, **Underline**, **Strikethrough**, **Inline code**, **Highlight**, **Link**; **Heading** (Text, Heading 1 to 3), **Bulleted list**, **Numbered list**, **Checklist**, **Quote**; **Code block**. A button shows as on when its format is at the selection; pressing it again removes the format. `Alt+F10` moves focus into the bar (also with no selection, for the caret's line); the arrow keys move along it, and `Escape` or `Tab` goes back to the text. **Heading**, **Highlight** and **Link** opened from the bar with the keyboard give focus back to their button when they close (after a pick, an Apply or `Escape`); opened with the pointer, or **Link** with `Ctrl+K`, focus goes back to the text.

**Keys in text:** `Ctrl+B`, `Ctrl+I`, `Ctrl+U` bold, italic, underline; `Ctrl+Shift+X` strikethrough; `Ctrl+K` a link; `Ctrl+Alt+C` turns the selection (or the line) into a code block. `Enter` continues a list (an empty item leaves it); `Shift+Enter` is a line break; `Ctrl+Enter` checks or unchecks a checklist item. In a list, `Tab` and `Shift+Tab` nest and lift items; elsewhere `Tab` moves focus on. `Ctrl`+click opens a link.

**Pasting:** HTML pasted into text is reduced to what a box can hold; scripts and `javascript:` or `data:` links are dropped. A pasted HTML table becomes one line per row, with the cells separated by tabs.

Spell-check in text follows Settings → Editor; it is always off in code.

## Code blocks

A code block is a CodeMirror editor inside a box, with a header row: the language on the left and **Copy** on the right.

### Creating one

- type ```` ``` ```` and `Enter` in a box (or ```` ```python ```` and `Enter` for a set language);
- **Code block** in the insert toolbar or the format bar;
- `Ctrl+Alt+C`, which turns the selected text, or the caret's line, into a code block;
- **Make code block** on the offer after a paste (below).

Then paste or type into it.

### Exactness

Text pasted or typed into a code block is stored as it is. The one change is line endings: CRLF and CR become LF as the text comes in. There are no auto-closing brackets, no completion, no smart quotes, no Markdown shortcuts, no re-indenting as you type and no trimming; spell-check and autocorrect are off; tabs stay tabs. Long lines never wrap: the block scrolls sideways.

When code is pasted from a page that puts coloured HTML on the clipboard beside the plain text (GitHub, documentation sites, editors), the block takes the plain text.

### Editing

- `Enter` keeps the current line's indentation.
- `Tab` indents (at the caret, or every selected line) and `Shift+Tab` outdents, with the block's own indentation: tabs when most indented lines start with one, else the widest of 8, 4 or 2 spaces that the lines use. A block with no indentation yet uses 2 for JSON and YAML, and the Settings → Editor **Indent width** (4 by default) for the rest. Outdenting only deletes whitespace, so tabs are never turned into spaces or back.
- The arrow keys at the first or last line, and `Ctrl+Enter`, leave the block. `ArrowDown` on the last line of a box's last block makes a line of text under it; that line is saved once something is typed in it. While it is empty it stays on screen when the box is left (another box, the format bar, another window), with the caret on it when you come back, but it isn't saved: a reload or another tab shows the box without it.
- `Backspace` in an empty block turns it back into a paragraph.
- `Alt+Up` and `Alt+Down` move the current line up or down.
- `Ctrl+Z` undoes, together with the rest of the box's text.

Line numbers are off by default. Each block turns them on or off from its language menu; Settings → Editor → **Line numbers by default** sets the default.

### Language

Languages: Shell, PowerShell, JSON, YAML, Python, JavaScript, TypeScript, Go, SQL, Terraform (HCL), Dockerfile, XML/HTML, Markdown and Plain text. The language sets the highlighting and the default indentation; code is never run or checked. Each language's highlighting loads when a block first needs it; if that fails, the code shows as plain text and the snackbar says so ("Couldn’t load Python highlighting. Reload the page to try again.").

The language is detected when a block is made from a paste, and again after each later paste while it is still detected. The header then reads, for example, "Shell · detected". Detection tries these rules first:

1. JSON: the text parses as JSON and starts with `{` or `[`;
2. a shebang on the first line names it (`sh`, `bash` or `zsh` give Shell, `python` Python, `node` JavaScript, `pwsh` PowerShell);
3. Dockerfile: the first instruction line starts with `FROM `;
4. Terraform (HCL): `resource "`, `variable "`, `provider "` or `module "` at the start of a line;
5. XML: the text starts with `<?xml` or a tag;
6. YAML: a `---` line and `key: value` lines;
7. Shell: a line starting with `$ `, or with `kubectl`, `aws`, `gcloud`, `curl`, `docker`, `git`, `helm` or `az` and a space.

When no rule applies, the guesslang model (from `@vscode/vscode-languagedetection`) runs in the browser, loaded the first time it is needed. Its guess counts when its confidence is at least 0.5; otherwise the block is Plain text.

The language button opens the block's menu: a search field (by name or another name, such as `tf`, `bash` or `yml`), the languages, **Line numbers**, **Detect again** and **Delete code block**. Picking a language fixes it: the header drops "· detected", and detection never changes it again. **Detect again** returns the block to detection.

In the menu, typing filters the list and makes the first match the active one; `Down` and `Up` move the active language (round from the end) and `Enter` picks it, while focus stays in the field. `Tab` goes on to **Line numbers**, **Detect again** and **Delete code block** (the arrow keys move between them). `Escape`, `Shift+Tab` from the field or `Tab` past the last button close the menu and return to the language button. Once typing pauses, a status line reads how many languages match. While the menu is open the box still counts as the one being typed in.

### Copy

**Copy** puts the block's code on the clipboard and reads "Copied" for 2 s. It writes two formats:

- `text/plain`: the block's text, exactly;
- `text/html`: the same text in a `<pre><code>` in a monospace font, so Teams, Outlook and OneNote keep it as preformatted text. It carries no token colours.

Copy works over plain HTTP on any address too: where the browser offers no Clipboard API (a page served over HTTP from another machine) or refuses it, the copy command puts both formats on the clipboard instead. `Ctrl+C` on a selection inside a block copies that text exactly.

### Code pasted into text

When you paste two lines or more into ordinary text and detection takes them for code, the snackbar offers "Looks like Shell. Make it a code block?" (with the language it found). **Make code block** puts the clipboard's plain text, exactly, in a code block where the paste went. Nothing converts on its own; editing the pasted text or pasting again withdraws the offer.

## Diagrams

Diagrams are draw.io diagrams, edited in the draw.io editor that the server itself serves at `/drawio/` (version in Settings → About). It runs in stealth mode with plugins off, so it makes no requests to diagrams.net, and its files are served with a Content-Security-Policy that allows the app's own origin only (plus `data:` and `blob:` URLs the editor makes itself): the browser refuses any request the editor would make to another host. A diagram from Insert → Mermaid… is styled with a web font from Google Fonts; that font is refused too, so its labels show in the browser's fallback font.

### Adding one

- **Diagram** in the insert toolbar opens the editor on a blank diagram. Nothing is made until the first **Save**; then the diagram goes into the page.
- Drop or paste a draw.io file into a box or on an empty spot: `.drawio`, `.drawio.svg`, `.drawio.png` or `.xml`. Pasted draw.io XML text (`<mxfile …>`) becomes a diagram too. A `.drawio.png` is recognised by its content, so a plain PNG stays an image.

### The editor

The editor opens in a dialog over the page, with draw.io's own interface; its theme follows the app's light or dark mode.

- **Save** stores the diagram and its SVG preview and keeps editing. **Save & Exit** saves and closes. **Exit** (also `Escape` or a click outside the dialog) with unsaved changes asks "Discard changes to this diagram?" (**Discard** or **Keep editing**). Leaving while a save is still being written, with nothing changed since, doesn't ask: the editor closes once the save is written, or stays open and says so if it couldn't be.
- While the editor is open, its changes are kept as a draft, 2 s after they pause and at once when the tab closes. Opening a diagram that has a draft asks "Restore unsaved diagram changes?" (**Restore** or **Discard**), under a preview of the last saved version and the time it was saved; **Discard** keeps that version. For a new diagram it says when the changes are from, and that **Discard** removes the diagram, as it was never saved. A new diagram's draft is kept in this browser until its first save, and the page offers it back when it next opens.
- If the editor doesn't load within 15 s, the dialog says "The diagram editor didn’t load." with **Retry** and **Close**. Nothing is made or changed. If the diagram itself can't be fetched it says "Couldn’t load the diagram." (with **Retry**), or "This diagram was deleted." with **Close** only when the server no longer has it.
- A save the server refuses (over 10 MB) or that can't reach it is reported above the editor, which stays open with the changes.

### In the page

A diagram shows as its SVG preview, scaled to its display width. Click it to select it; drag the corner handle to resize it (the aspect ratio is kept). Double-click it, **Edit** in the bar under it, or `Enter` while it is selected, to open the editor. From the keyboard: in its box, the arrow keys move onto the diagram and select it. Its menu (**Diagram options**) has **Edit**, **Download .drawio**, **Download .svg**, **Download .png** and **Delete diagram**; `Delete` with the diagram selected removes it too, and the box's undo brings it back.

In the dark theme the preview's colours follow the app's mode. A preview that can't be fetched shows a frame saying "Couldn’t load the diagram."; an image, "Couldn’t load the image.", in the box and in the full-size view alike.

Search finds the text labels of diagrams. If a save meets a newer version saved elsewhere (another tab), it isn't lost: it goes on as a new diagram in a conflicting copy of the box (see [Saving and other tabs](#saving-and-other-tabs)).

The diagram source (XML) and the preview are stored in the database; the preview is only ever shown through an `<img>`, so nothing in a diagram's SVG runs.

## Images

Paste an image, drop an image file on a box or an empty spot, or use **Image** in the insert toolbar to pick a file. PNG, JPEG, GIF and WebP are taken, up to 25 MB each; the file's first bytes decide its type, not its name. Other files are refused with "Only PNG, JPEG, GIF and WebP images can be added."; larger ones with "Images can be up to 25 MB."

An upload that takes longer than a moment shows "Uploading image…" until the last one running is done. Any other failed upload says "Couldn’t upload the image. Try again." and leaves nothing in the box. A refusal or a failure said while other uploads run replaces "Uploading image…" for its six seconds (or until dismissed); then "Uploading image…" comes back if any are still running. An upload refused because the session ended says nothing, since the sign-in screen is shown instead. If the box picked into is deleted in another tab while the file picker is open, the image goes into a new box where that box was.

An image goes in at its own width, scaled down to fit the box. A PNG that declares 144 DPI (as screenshots from a 2× display do) goes in at half its pixel width, one at 216 DPI at a third. Click an image to select it and drag its corner to resize it. Double-click it, or press `Enter` while it is selected, to open it full size. An image larger than the window is fitted to it, and a click switches between fitted and actual size, keeping the point clicked under the pointer; the bar's **Actual size** button shows the middle of the image. `Escape`, **Close** or a click outside closes the view.

Each image is stored once, by the SHA-256 of its bytes, in the data directory's `assets/` folder.

## Search and find on page

### Search

`Ctrl+E`, or a click on the search bar, opens search across all notes: page titles, text, code and diagram labels. Chips narrow it to **All notebooks**, **This notebook** or **This section**.

- With nothing typed, it lists the recently changed pages.
- Every word typed must match, and the last one matches as the start of a word, so results follow typing. Punctuation is searched for as typed: `--output`, `a*b`, `NOT` and `(` are text, not query syntax. Matching ignores case and accents.
- Each result shows the page's title, "Notebook › Section" and a snippet with the match marked; its icon says whether the title, text, code or a diagram's labels matched. Up to 50 results.
- With nothing found it says "No matches for “‹query›”"; while **This notebook** or **This section** is on, **Search all notebooks** widens it.
- A result on a page that has gone to Trash (or was deleted) is not listed, also when it goes while the results are open. If a search fails, only "Couldn’t search. Try again." shows, not the results of the search before.
- For screen readers, the number of results or "No matches for “‹query›”" is read once the results have settled (half a second after they arrive).
- `Up` and `Down` move through the results; `Enter` opens one, scrolls to its box and marks the matches there. `Ctrl+F` finds the query on the open page instead. `Escape` closes search.

Pages in Trash are not searched.

### Find on page

`Ctrl+F` on an open page, or **Find on page** in the page menu, opens the find bar in the sheet bar, where the insert tools were (they come back when it closes); it covers neither the title nor the page. It searches the page's boxes, text and code alike, case-insensitive, including code lines that are not drawn yet (the browser's own find can't see those). It shows the count ("2 of 7", or "No matches"); `Enter` and `Shift+Enter` go to the next and previous match, and `Escape` closes it. `Tab` moves through it in the order it shows: from the field to **Previous match**, **Next match**, **Close find**, then **Page options**. It opens on the text selected on the page, when that is a short piece of one line. With no page open, `Ctrl+F` is the browser's.

## Saving and other tabs

If the app can't load at all, it says why: "Couldn’t load Daedalus", then "Can’t reach the server." or "The server answered with an error." with the error code on a line of its own (for example "Error 500 · internal_error"), and **Retry**.

There is no Save button. A box saves a moment after typing stops (600 ms) and when it loses focus; moves and resizes save on drop; titles save as typed. The status in the top bar reads **Saving…**, **Saved**, **Offline** (the server can't be reached; changes wait and go when it is back. The app tries again after a pause that grows from 1 s to 30 s, and at once when the browser's network comes back or the tab is shown again) or **Not saved** (the server refused a box: a note on the box's top edge says why, for example "This box is too large to save (5 MB limit)."; the box can still be dragged by its top edge where the note covers it).

Changes not yet confirmed by the server are kept in the browser's storage (IndexedDB), so a refresh, a closed tab or a server restart doesn't lose them; they are sent again on the next visit or reconnect. Where the browser can't keep them, a note above the page says so, and closing the tab with changes waiting asks first.

Every open tab follows changes live. When two tabs edit the same box's text, the one that saves second doesn't overwrite the first: its box shows the saved text, and its own text goes into a **conflicting copy**, a new box placed 24 px to the right, with the chip "Conflicting copy · edited here at 14:02" and the buttons **Keep this copy** (it becomes an ordinary box; if the server refuses, the chip comes back and the snackbar says "Couldn’t keep this copy.") and **Delete copy**. Moving a box in one tab while typing in it in another is not a conflict. For titles, names, positions and order, the newer copy wins.

A page sent to Trash in another tab stays open here with "This page is in Trash." and **Restore**; its boxes still save.

## Trash

Deleted notebooks, sections and pages go to Trash with everything under them. **Trash**, under the notebooks, opens the Trash view: each entry with its kind, name, where it was and what went with it, when it was deleted and how many days it has left, and the buttons **Restore** and **Delete forever** (which asks first).

**Restore** puts the item back where it was. If its notebook or section has gone (deleted for good, or itself in Trash), a section goes to a notebook named "Restored" and a page to a section named "Restored" in the first notebook, each made if needed; a subpage whose parent page has gone goes to the top level of its section.

Items stay in Trash for 30 days (Settings → Trash → **Keep items for**: 7, 14, 30, 60 or 90 days); the daily cleanup at 03:30 server time then deletes them for good. **Empty Trash** in Settings → Trash deletes everything in it now, after asking.

Boxes have no Trash entry: a deleted box comes back with **Undo** in the snackbar or the page's undo (`Ctrl+Z`). The daily cleanup also removes diagrams and images that no box uses any more, once they are a day old; those still shown on a page in Trash stay until that page is deleted for good.

## Backups and restore

A backup is a zip file holding a versioned JSON export of every notebook, section, page, box, diagram and setting, and the image files. It holds no passcode or sessions. Backups are written to `$DATA_DIR/backups/` as `daedalus-YYYYMMDD-HHMMSS.zip`, named by the UTC time they were taken.

Settings → **Backup & restore**:

- **Schedule:** Off, Daily (the default) or Weekly (Mondays), **At** a time of day (03:00 by default, server time), with **Backups kept** (14 by default). See [Settings](configuration.md#backup--restore).
- **Back up now** writes a backup straight away.
- **Backups** lists every backup on the server, newest first, with its time and size, and **Download** and **Delete**.
- **Restore from a file** takes a backup zip (up to 1 GB) from this or another Daedalus instance. To restore one from the list, download it first. A larger file is refused with "That file is over the 1 GB limit. Nothing was changed." before anything is asked or sent.

A restore asks first ("Restore from this file?"), after sending this tab's unsaved changes; if some couldn't be sent, it says they will be replaced too. Then the server:

1. checks the whole file first (its layout, its schema version, every row, every image against its hash), and refuses a backup from a newer version of Daedalus; one from an older version is upgraded;
2. takes a safety backup of the current data into `backups/`, so the restore can be undone by restoring that;
3. replaces all data in one transaction and rebuilds the search index. If any step fails, the data stays as it was.

While the file is sent and restored, a line under the buttons says "Restoring from ‹name› (‹size›)…", and the buttons are unavailable. Every open tab then drops what it hadn't saved and loads the restored data. The passcode and sign-ins stay as they were.

A scheduled backup missed while the server was down runs once when it starts again.

## Keyboard shortcuts

Anywhere in the app (also while typing in a box):

| Keys | Action |
|---|---|
| `Ctrl+E` | Search |
| `Ctrl+F` | Find on page (the browser's find when no page is open) |
| `Ctrl+Alt+N` | New page after the open one |
| `Ctrl+Alt+]` / `Ctrl+Alt+[` | Nest the open page under the one above / move it up a level |
| `Ctrl+\` | Hide or show the navigation |

On the page, with no box being typed in:

| Keys | Action |
|---|---|
| Arrow keys | Move the selected boxes 8 px (`Up` and `Down` 24 px with the Ruled background) |
| `Shift+Right`, `Shift+Left` | Widen, narrow the selected boxes 8 px (1 px with snapping off) |
| `Delete`, `Backspace` | Delete the selected boxes (Undo in the snackbar) |
| `Ctrl+Z`, `Ctrl+Shift+Z` or `Ctrl+Y` | Undo, redo page operations |
| `Enter` | Type in the selected box |
| `Shift+F10`, menu key | The selected box's menu |
| `Escape` | Clear the selection |
| `Shift`+click on a grip | Add the box to the selection |
| `Alt` while dragging | Place without snapping |

In a box:

| Keys | Action |
|---|---|
| `Ctrl+B`, `Ctrl+I`, `Ctrl+U` | Bold, italic, underline |
| `Ctrl+Shift+X` | Strikethrough |
| `Ctrl+K` | Link |
| `Ctrl+Alt+C` | Code block from the selection or line |
| `Alt+F10` | Focus the format bar |
| `Ctrl+Enter` | Check or uncheck a checklist item; in a code block, leave it |
| `Enter` on a selected diagram or image | Open the diagram's editor, or the image's full-size view |
| `Shift+Enter` | Line break |
| `Tab`, `Shift+Tab` | Nest, lift a list item; in a code block, indent, outdent |
| `Ctrl+Z`, `Ctrl+Shift+Z` or `Ctrl+Y` | Undo, redo in the box |
| `Escape` | Leave the box (it stays selected) |

In the navigation lists (each one `Tab` stop): `Up`, `Down`, `Home`, `End` move; `Enter` opens; `F2` renames; `Alt+Shift+Up` and `Alt+Shift+Down` reorder; `Shift+F10` or the menu key opens the row's menu; in the pages list `Right` and `Left` open and fold subpages.

## Limits

| Item | Limit |
|---|---|
| A box's document (as JSON) | 5 MB |
| A diagram's XML, and its SVG preview | 10 MB each |
| An image (PNG, JPEG, GIF or WebP) | 25 MB |
| A backup to restore | 1 GB |
| Subpages below a top-level page | 2 levels |
| Box position | 0 to 100,000 px each way |
| Box width | 120 px at least when set; 640 px automatic for text, 1000 px with a code block or diagram |
| Search results | 50 |
