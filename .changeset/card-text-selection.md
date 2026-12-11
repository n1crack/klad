---
'@klad/core': patch
---

Dragging in Safari no longer selects the text on the cards. Text in a card that sets `user-select: text` can be selected, and a drag that starts on it selects instead of panning or moving the card; so does one that starts in a field. An image or a link in a card no longer starts the browser's own drag in the middle of a pan.
