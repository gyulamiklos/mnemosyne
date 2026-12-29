<div align="center">

<img src="frontend/public/favicon.png" width="88" alt="">

# Mnemosyne

**Your family's photos, documents and family tree in one app, on your own computer.**

[**Download**](https://github.com/gyulamiklos/mnemosyne/releases/latest) · [User guide](docs/user-guide.md) · [How it works inside](docs/development.md)

Windows · macOS · Linux · English and Hungarian · MIT licence

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/tree-dark.webp">
  <img src="docs/images/tree-light.webp" alt="The family tree with the profile of one person open beside it">
</picture>

<p align="center"><sub>The family in these pictures is invented, and so are its photos.</sub></p>

Mnemosyne finds the faces in a folder of photos and groups them. You say who is who, and connect them into a family tree. Letters, certificates, events and stories then find their place beside the people they belong to.

There is no account and no subscription. Your data stays on your computer unless you decide to share it.

## A look around

<table>
<tr>
<td width="50%"><img src="docs/images/faces.webp" alt="Groups of faces with names"><br><b>Faces.</b> Recognised on your own computer. Name a group once, and every photo of that person is found.</td>
<td width="50%"><img src="docs/images/photos.webp" alt="The photo gallery"><br><b>Photos.</b> Filter by person, give a scanned print its real date. The original files are never changed.</td>
</tr>
<tr>
<td><img src="docs/images/documents.webp" alt="The list of documents"><br><b>Documents.</b> Certificates, letters, land records and your own writing, linked to people and usable as sources.</td>
<td><img src="docs/images/connections.webp" alt="A graph of who appears together in photos"><br><b>Connections.</b> Who appears with whom in photos, and who links one circle of the family to another.</td>
</tr>
</table>

There is also a timeline of events, a finder for how two people are related, statistics, search over everything (<kbd>Ctrl</kbd>+<kbd>K</kbd>), and GEDCOM import and export for other genealogy programs. The [user guide](docs/user-guide.md#what-you-can-do) covers all of it.

## Getting started

1. **Download** the file for your computer from the [latest release](https://github.com/gyulamiklos/mnemosyne/releases/latest) and unpack it.

   | | File | Start |
   |---|---|---|
   | Windows 10 or newer | `Mnemosyne-windows.zip` | `Mnemosyne.exe` |
   | macOS 11 or newer | `Mnemosyne-mac.zip` | `Mnemosyne.app` |
   | Linux, glibc 2.35 or newer | `Mnemosyne-linux.tar.gz` | `./Mnemosyne/Mnemosyne` |

   The Mac file can arrive a little later than the others. If it is missing, take it from the [release before](https://github.com/gyulamiklos/mnemosyne/releases).

2. **Scan.** On the *Scan* tab choose the folder of your photos. The first scan also downloads the face recognition model, about 300 MB.
3. **Name the faces** on the *Clusters* tab.
4. **Build the tree** on the *Genealogy* tab, and link each person to their faces.

> [!NOTE]
> The app is not signed, so macOS blocks it the first time. Try to open it once, then choose **System Settings → Privacy & Security → Open Anyway**.

Later versions install themselves from the update icon when you ask for it.

## Sharing with the family

<img src="docs/images/hub-phone.webp" align="right" width="230" alt="The family hub on a phone">

The optional **family hub** is a small server of your own. Relatives open it in a browser, on a phone or a computer, with nothing to install.

- They look at the tree and the photos, and send photos, stories and corrections.
- You choose what goes there, and see every person, photo and document before it is sent.
- Each relative is a viewer, an editor or an administrator, and earlier states of the tree can be brought back.
- To try it, one command starts a hub on your own computer.

Setting one up: [on a server](docs/hub-server.md) or [at home](docs/hub-local.md) (the second is in Hungarian).

<br clear="right">

## Privacy

Face recognition, the tree and the search work offline. Four things use the internet:

| | What leaves the computer | At first |
|---|---|---|
| Update check | A question to GitHub, with nothing about you | On |
| Family hub | What you reviewed and published, to your own server | Off |
| AI assistant | Your questions and the family data needed to answer them, to the provider whose key you enter | Off |
| Web research | Names, places and years of a search, to the search provider | Off |

Anything can be marked **private**. It then stays out of every export, off the hub, and hidden from the assistant unless you allow it there. What you download for yourself, such as photos or a picture of the tree, can still contain it.

## Under the hood

| | |
|---|---|
| Desktop app | Python, FastAPI and one SQLite database per project; a React and TypeScript interface in a window of its own |
| Faces | InsightFace for recognition and DBSCAN for grouping, on the CPU |
| Family hub | A separate FastAPI service with roles, drafts, a review and a history, behind Caddy |
| AI assistant | Read-only tools over the database, with a provider of your choice |
| Releases | PyInstaller bundles for three systems, built by GitHub Actions |

To try it from source with the invented family of the pictures (Linux or macOS, Python 3.11, Node 20 and a C++ compiler):

```bash
git clone https://github.com/gyulamiklos/mnemosyne.git && cd mnemosyne
python3.11 -m venv .venv && .venv/bin/pip install -r requirements.txt
(cd frontend && npm ci)
scripts/try-looks.sh
```

[docs/development.md](docs/development.md) explains how each part works and why it was built that way. The design system is in [DESIGN.md](DESIGN.md), and lasting decisions are in [docs/decisions.md](docs/decisions.md).

## Licence

[MIT](LICENSE) © Gyula Miklós
