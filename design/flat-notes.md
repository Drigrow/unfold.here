# Flat frontend direction

This frontend is the everyday reading and publishing interface, and will remain available as a fallback if a later book presentation is impractical.

References reviewed:

- [Paul Stamatiou](https://paulstamatiou.com/): writing and photography share a personal site while keeping their own presentation.
- [Gwern's design notes](https://gwern.net/design): readable typography, clear hierarchy, and progressive enhancement.
- [Bear Blog](https://bearblog.dev/): low overhead and a direct route to the writing.

The implementation uses system fonts, a quiet blue accent, fine separators, serif titles, a narrow reading column and a broader index. The homepage introduces the author, links to actual project groups, then shows recent writing and photography. Projects remain an archive of writing by the first tag. Album frames preserve image proportions.

Dark mode, keyboard focus, language switching and compact mobile navigation use the same components. The admin shares the palette while giving more room to the editor, upload actions, preview and publishing controls. No reference site's code or imagery was copied, and no external font or decorative asset is required.
