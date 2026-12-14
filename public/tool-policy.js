// MCP ToolAnnotations: absent readOnlyHint means false, absent openWorldHint
// means true. destructiveHint only describes writes; an explicit conflict
// with readOnlyHint is treated conservatively by Lens.
export const annotationDefaults = Object.freeze({
  readOnlyHint: false,
  openWorldHint: true,
  destructiveHint: true,
  idempotentHint: false
});

export function approvalReasons(tool) {
  const hints = tool.annotations ?? {};
  const reasons = [];
  const readOnly = hints.readOnlyHint === true;
  if (!readOnly) reasons.push('The tool is not declared read-only, so it may change data.');
  if (hints.openWorldHint !== false) reasons.push(hints.openWorldHint === undefined
    ? 'The server omitted openWorldHint. MCP defaults it to true, so Lens asks before allowing possible interaction with external entities.'
    : 'The server declares openWorldHint: true, so this tool may interact with external entities.');
  if (readOnly && hints.destructiveHint === true) reasons.push('The server explicitly declares both read-only and destructive behavior. Lens asks for approval when these hints conflict.');
  return reasons;
}

export function canRunWithoutApproval(tool) {
  return approvalReasons(tool).length === 0;
}

// Preserve an explicit selection saved before Lens applied the open-world
// default. Selection exposes a tool to the model; execution checks it anew.
export function wasSelected(tool, saved) {
  const previous = saved.get(tool.rawName ?? tool.name);
  if (previous === canRunWithoutApproval(tool)) return true;
  const hints = tool.annotations;
  return previous === true && hints?.readOnlyHint === true &&
    hints.destructiveHint !== true && hints.openWorldHint === undefined;
}
