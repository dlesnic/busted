// Lists here are rebuilt from scratch when something changes. Without this, the keyboard's place is lost each time.

const CONTROLS = "button, input, select, a[href], [tabindex]";
const keyOf = (row) => row.dataset.key || row.dataset.site || row.dataset.id || "";

/**
 * Call before rebuilding `root`; call what it returns afterwards. If the focus was on a control inside a row
 * (`rowSelector`), it goes back to the control at the same place in the row with the same key.
 */
export function rememberFocus(root, rowSelector) {
  const at = document.activeElement;
  const row = root.contains(at) ? at.closest(rowSelector) : null;
  if (!row) return () => {};
  const key = keyOf(row), index = [...row.querySelectorAll(CONTROLS)].indexOf(at);
  return () => {
    const again = [...root.querySelectorAll(rowSelector)].find((r) => keyOf(r) === key);
    again?.querySelectorAll(CONTROLS)[index]?.focus({ preventScroll: true });
  };
}
