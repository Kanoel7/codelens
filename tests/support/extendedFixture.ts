// Synthetic repository for the normal vs extended Code Lens board: a price rule changes behaviour, its caller does not.
// The scripted agent builds both analyses from the same Git diff (Before from `git show HEAD:`, After from the working
// files, exact lines read from the files). Extended adds, only on explicit request: the unchanged caller's helper, line
// notes on why the change matters, a side frame with the real class declarations (inherits / owns, proved by the
// declaration and member lines) and a short "not shown" list in limitations. Nothing here is copied from a real project.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { git, tempBase } from './gitFixture';

export const EXT_MARKERS = { body: 'CL_EXT_BODY_MARKER_R2', note: 'CL_EXT_NOTE_MARKER_K7 rule now caps big orders' };
const PRICING_BEFORE = `export abstract class PriceRule {
  abstract apply(amount: number): number;
}

export class VolumeDiscount extends PriceRule {
  apply(amount: number): number {
    return amount;
  }
}
`;
const PRICING_AFTER = `export abstract class PriceRule {
  abstract apply(amount: number): number;
}

export class VolumeDiscount extends PriceRule {
  apply(amount: number): number {
    const capped = Math.min(amount, 1000); // ${EXT_MARKERS.body}
    return capped > 100 ? capped * 0.9 : capped;
  }
}
`;
const CART = `import { PriceRule, VolumeDiscount } from './pricing';

export class Cart {
  items: number[] = [];
  rule: PriceRule = new VolumeDiscount();

  total(): number {
    return this.items.reduce((sum, price) => sum + price, 0);
  }

  checkout(): string {
    const amount = this.rule.apply(this.total());
    return 'paid ' + amount;
  }
}
`;

export function pricingRepo(label = 'pricing') {
  const dir = tempBase(label);
  git(dir, 'init', '-q', '-b', 'main');
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'src', 'pricing.ts'), PRICING_BEFORE);
  writeFileSync(join(dir, 'src', 'cart.ts'), CART);
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'initial');
  writeFileSync(join(dir, 'src', 'pricing.ts'), PRICING_AFTER);
  return dir;
}

/** Whole block (declaration line to its closing brace) whose first line matches `start`, with its 1-based start line. */
function block(text: string, start: RegExp) {
  const lines = text.split('\n');
  const first = lines.findIndex(line => start.test(line));
  if (first < 0) return null;
  let depth = 0;
  for (let i = first; i < lines.length; i++) {
    depth += (lines[i].match(/\{/g) ?? []).length - (lines[i].match(/\}/g) ?? []).length;
    if (depth === 0) return { sourceText: lines.slice(first, i + 1).join('\n'), startLine: first + 1 };
  }
  return null;
}
const lineOf = (m: { sourceText: string; startLine: number }, needle: string) => m.startLine + m.sourceText.split('\n').findIndex(line => line.includes(needle));


export function pricingAnalysis(repo: string, extended: boolean) {
  const show = (path: string) => git(repo, 'show', `HEAD:${path}`);
  const read = (path: string) => readFileSync(join(repo, path), 'utf8');
  const pricing = { before: show('src/pricing.ts'), after: read('src/pricing.ts') }, cart = { before: show('src/cart.ts'), after: read('src/cart.ts') };
  const both = (files: { before: string; after: string }, start: RegExp) => ({ before: block(files.before, start), after: block(files.after, start) });
  const apply = both(pricing, /^\s+apply\(amount: number\): number \{/), checkout = both(cart, /^\s+checkout\(\)/), total = both(cart, /^\s+total\(\)/);
  const ruleType = both(pricing, /^export abstract class PriceRule/), discountType = both(pricing, /^export class VolumeDiscount/), cartType = both(cart, /^export class Cart/);
  const method = (id: string, qualifiedName: string, filePath: string, sides: { before: ReturnType<typeof block>; after: ReturnType<typeof block> }) =>
    ({ id, qualifiedName, signature: (sides.after ?? sides.before)!.sourceText.split('\n')[0].trim(), filePath, before: sides.before, after: sides.after });
  const methods = [method('apply', 'VolumeDiscount::apply()', 'src/pricing.ts', apply), method('checkout', 'Cart::checkout()', 'src/cart.ts', checkout)];
  const flow = {
    id: 'f-price', title: 'Big orders are capped before the volume discount', summary: 'checkout() asks its price rule; VolumeDiscount.apply() now caps the amount and discounts above 100.', entryMethodId: 'checkout',
    limitations: ['Static source path, not a runtime trace.'] as string[],
    cards: [{ id: 'c-checkout', methodId: 'checkout', role: 'flow', className: 'Cart' }, { id: 'c-apply', methodId: 'apply', role: 'flow', className: 'VolumeDiscount' }] as Array<Record<string, unknown>>,
    edges: [
      { id: 'e-b-apply', side: 'before', from: 'c-checkout', to: 'c-apply', callsiteLine: lineOf(checkout.before!, 'this.rule.apply('), kind: 'call', changeKind: 'unchanged', epistemicStatus: 'static_possible' },
      { id: 'e-a-apply', side: 'after', from: 'c-checkout', to: 'c-apply', callsiteLine: lineOf(checkout.after!, 'this.rule.apply('), kind: 'call', changeKind: 'unchanged', epistemicStatus: 'static_possible' },
    ] as Array<Record<string, unknown>>,
    notes: [] as Array<Record<string, unknown>>,
    sections: [{ id: 's-cap', cardId: 'c-apply', title: 'NEW: cap at 1000, then discount', open: true, color: 'green', after: { start: lineOf(apply.after!, 'Math.min'), end: lineOf(apply.after!, 'return capped') } }],
  };
  flow.limitations.push('apply() is called through the PriceRule field (virtual dispatch); VolumeDiscount is the only rule in this repository.');
  const frames: Array<Record<string, unknown>> = [flow];
  if (extended) {
    methods.push(method('total', 'Cart::total()', 'src/cart.ts', total), method('t-rule', 'PriceRule', 'src/pricing.ts', ruleType), method('t-discount', 'VolumeDiscount', 'src/pricing.ts', discountType), method('t-cart', 'Cart', 'src/cart.ts', cartType));
    flow.cards.push({ id: 'c-total', methodId: 'total', role: 'context', className: 'Cart', roleReason: 'Unchanged: the amount the rule receives' });
    flow.edges.push(
      { id: 'e-b-total', side: 'before', from: 'c-checkout', to: 'c-total', callsiteLine: lineOf(checkout.before!, 'this.total('), kind: 'call', changeKind: 'unchanged', epistemicStatus: 'source_resolved' },
      { id: 'e-a-total', side: 'after', from: 'c-checkout', to: 'c-total', callsiteLine: lineOf(checkout.after!, 'this.total('), kind: 'call', changeKind: 'unchanged', epistemicStatus: 'source_resolved' },
    );
    flow.notes.push(
      { id: 'n-why', cardId: 'c-apply', side: 'after', line: lineOf(apply.after!, 'Math.min'), text: EXT_MARKERS.note, color: 'pink' },
      { id: 'n-caller', cardId: 'c-checkout', side: 'after', line: lineOf(checkout.after!, 'this.rule.apply('), text: 'Unchanged caller: every checkout now gets the cap', color: 'yellow' },
    );
    flow.limitations.push('Not shown: README and tests (no behaviour change); other PriceRule subclasses: none found.');
    frames.unshift({
      id: 'f-classes', title: 'Who owns the pricing logic', summary: 'Cart owns one PriceRule, created as VolumeDiscount; VolumeDiscount inherits PriceRule.', placement: 'side', entryCardId: 'k-cart',
      limitations: ['Ownership from the field declaration; no other place creates a PriceRule in this repository.'],
      cards: [
        { id: 'k-cart', methodId: 't-cart', kind: 'type', role: 'context', className: 'Cart', roleReason: 'Owns the price rule' },
        { id: 'k-discount', methodId: 't-discount', kind: 'type', role: 'context', className: 'VolumeDiscount', roleReason: 'The rule that changes' },
        { id: 'k-rule', methodId: 't-rule', kind: 'type', role: 'context', className: 'PriceRule', roleReason: 'Base class of all price rules' },
      ],
      edges: [
        { id: 'r-owns', side: 'after', from: 'k-cart', to: 'k-discount', callsiteLine: lineOf(cartType.after!, 'new VolumeDiscount('), kind: 'owns', changeKind: 'unchanged', epistemicStatus: 'source_resolved' },
        { id: 'r-owns-b', side: 'before', from: 'k-cart', to: 'k-discount', callsiteLine: lineOf(cartType.before!, 'new VolumeDiscount('), kind: 'owns', changeKind: 'unchanged', epistemicStatus: 'source_resolved' },
        { id: 'r-inherits', side: 'after', from: 'k-discount', to: 'k-rule', callsiteLine: discountType.after!.startLine, kind: 'inherits', changeKind: 'unchanged', epistemicStatus: 'source_resolved' },
        { id: 'r-inherits-b', side: 'before', from: 'k-discount', to: 'k-rule', callsiteLine: discountType.before!.startLine, kind: 'inherits', changeKind: 'unchanged', epistemicStatus: 'source_resolved' },
      ],
      notes: [], sections: [],
    });
  }
  return {
    title: extended ? 'Big orders capped before the volume discount (extended)' : 'Big orders capped before the volume discount',
    strategy: 'forensic',
    repository: { name: 'synthetic-pricing', branch: 'main', scope: 'working', baseCommit: git(repo, 'rev-parse', 'HEAD').trim(), targetCommit: null },
    task: { status: 'not_provided' }, agentContext: { handoffStatus: 'unavailable', agentEvents: [], decisions: [], reviewFindings: [] },
    files: [{ path: 'src/pricing.ts', language: 'typescript', classNames: ['PriceRule', 'VolumeDiscount'] }, { path: 'src/cart.ts', language: 'typescript', classNames: ['Cart'] }],
    methods,
    codeMap: { frames },
  };
}

export function writeDraft(drafts: string, file: string, analysis: object) {
  mkdirSync(drafts, { recursive: true });
  writeFileSync(join(drafts, file), JSON.stringify(analysis));
  return analysis;
}
