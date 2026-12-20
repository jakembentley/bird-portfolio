# Bird Portfolio

A bird photography portfolio with a map of where each photo was taken and field-guide notes for every species, plus a local admin panel for editing it all.

## Run it

```
npm install      # first time only
npm start
```

- Portfolio: http://localhost:4321/
- Admin panel: http://localhost:4321/admin/

The server only listens on your own machine (127.0.0.1), so nobody else can reach the admin panel.

## Admin panel

**Photos tab**
- The list starts filtered to *Missing location*.
- Click a photo, then set its location in any of these ways:
  - click the map
  - drag the pin
  - search for a place
  - click a saved-place chip
- Name the place and press **Save photo** (or Ctrl+S).
- To give many photos the same spot, tick them, set the location once, and press **Apply this location to selected**.
- You can also edit the title, species, notes, *Featured* (featured photos can appear as the homepage hero) and *Hidden*.

**Import new photos**: rescans the source folder in `config.json`.
- Makes web-sized copies of new photos and reads their date and camera settings.
- Re-edited photos are refreshed without losing your titles or locations.
- New photos are tagged with a species automatically when the filename contains a known keyword. For example, `titmouse_...jpg` is tagged Tufted Titmouse.

**Species tab**: edit the facts, measurements and summaries, or add a new species. The "Filename keywords" field controls the automatic tagging.

**Site text tab**: edit the title, tagline, about text, your name and contact details.

## Publishing

Everything the public site needs is in the `site/` folder: HTML, the resized photos, and `site/data/*.json`. You can upload that folder as-is to any static host, such as GitHub Pages, Netlify or Cloudflare Pages. Make your edits locally in the admin panel, then re-upload `site/`.

## Files

- `server.mjs`: local server and admin API
- `lib/importer.mjs`: photo resizing, EXIF reading and species auto-tagging
- `admin/`: admin panel
- `site/`: the public portfolio
- `config.json`: source photo folder and port (copy `config.example.json` to create it; it is git-ignored)
