/** Puts the cursor in the coach's message field after a page sent the user there
 *  to write ("Ask for something else"). The field comes with the next page, so
 *  this looks for it for a moment, and gives up quietly when it does not come. */
export function focusMessageField(tries = 40): void {
  const field = document.getElementById("message");
  field?.focus();
  // A page kept hidden has the field too, but it takes no focus until it shows.
  if (field && document.activeElement === field) return;
  if (tries > 0) setTimeout(() => focusMessageField(tries - 1), 50);
}
