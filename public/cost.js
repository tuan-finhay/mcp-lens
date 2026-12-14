export function usageTotals(runs,prior={}) {
  const totals={turns:0,priced:0,input:0,output:0,usd:0,...prior};
  for (const run of runs) {
    if (run.kind==='connection_test') continue;
    totals.turns++;
    if (Number.isSafeInteger(run.savedTokens) && run.savedTokens>0)
      totals.savedTokens=(totals.savedTokens || 0)+run.savedTokens;
    const input=run.usage?.prompt_tokens,output=run.usage?.completion_tokens;
    if (Number.isSafeInteger(input) && input>=0) totals.input+=input;
    if (Number.isSafeInteger(output) && output>=0) totals.output+=output;
    if (Number.isFinite(run.costUSD) && run.costUSD>=0) {
      totals.usd+=run.costUSD;
      totals.priced++;
    }
  }
  return totals;
}
export function costText(t) {
  if (!t?.turns) return '';
  const amount=t.priced ? '≈ $'+t.usd.toFixed(6)+(t.priced<t.turns?' ('+t.priced+'/'+t.turns+' turns priced)':'') : 'Cost unavailable';
  return 'Chat · '+t.input.toLocaleString()+' input · '+t.output.toLocaleString()+' output · '+amount+savingsText(t.savedTokens);
}

export function savingsText(count) {
  return Number.isSafeInteger(count) && count>0 ? ' · ≈ '+count.toLocaleString()+' tokens saved' : '';
}
