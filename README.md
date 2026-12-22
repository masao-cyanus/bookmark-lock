# Bookmark Lock

A lightweight Firefox extension that freezes your bookmark layout, lets you keep up to 3 saved layout snapshots, and automatically reverts accidental changes.

## Features

- **One-Click Protection**: Toggle layout locking on or off from the toolbar popup (`LOCK LAYOUT`), with a timestamp showing when the locked layout was kept.
- **Automatic Restoration**: Instantly reverts accidental creations, edits, renames, moves, and deletions for bookmarks, folders, and separators.
- **3 Saved Layout Slots**: Save up to 3 bookmark layouts with timestamps, rename each slot inline (auto-saved as you edit), apply any saved slot on demand, or delete a slot (remaining slots automatically shift up). When all 3 slots are occupied, saving warns you before replacing the oldest slot.
- **Visual Status Badge**: Displays a `🔒` badge on the toolbar icon while locked, including across browser restarts.
- **Private & Local**: Stores your lock state and layout snapshots locally in the browser with no external data collection.

## Usage

1. Arrange your bookmarks the way you want to keep them.
2. Click the **Bookmark Lock** icon in the Firefox toolbar and switch **LOCK LAYOUT** on (the kept time is displayed underneath).
3. Use **Save** under **SAVED SLOTS** to store up to 3 bookmark layouts, and use **Apply** or **Delete** on any saved slot.
4. To make intentional changes while locked, switch **LOCK LAYOUT** off, edit your bookmarks, and switch it back on to capture the updated layout.

## Requirements

- Firefox `142.0` or later (Manifest V3)

> **Important:** Do not use Bookmark Lock alongside Firefox Sync or other bookmark synchronization services. Synced changes from other devices will be treated as unauthorized modifications and reverted.

## License

[MIT](LICENSE)
