// axe over the shared primitives in the states people meet them: open
// dialogs, sheets and menus, a tab set, labelled form controls, a progress bar.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { I18nProvider } from '@/lib/i18n';
import { Button } from './button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './dialog';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from './sheet';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './dropdown-menu';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './tabs';
import { Checkbox } from './checkbox';
import { Progress } from './progress';
import { axeViolations } from '../../../tests/helpers/axe';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia ??= ((q: string) => ({
    matches: false, media: q, onchange: null, addEventListener() {}, removeEventListener() {},
    addListener() {}, removeListener() {}, dispatchEvent: () => false,
  })) as typeof window.matchMedia;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
  document.body.innerHTML = '';
});

async function mount(node: ReactNode) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(<I18nProvider initial="en"><main>{node}</main></I18nProvider>); });
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
}

describe('ui primitives pass axe (WCAG 2.2 A/AA)', () => {
  it('button: text and icon-only with a name', async () => {
    await mount(<><Button>Save</Button><Button size="icon" aria-label="Close"><svg aria-hidden="true" /></Button></>);
    expect(await axeViolations()).toEqual([]);
  });

  it('dialog, open', async () => {
    await mount(
      <Dialog open onOpenChange={() => {}}>
        <DialogContent>
          <DialogTitle>Rename</DialogTitle>
          <DialogDescription>Give the file a new name.</DialogDescription>
        </DialogContent>
      </Dialog>,
    );
    expect(document.querySelector('[role=dialog]')).not.toBeNull();
    expect(await axeViolations()).toEqual([]);
  });

  it('sheet, open', async () => {
    await mount(
      <Sheet open onOpenChange={() => {}}>
        <SheetContent>
          <SheetTitle>Details</SheetTitle>
          <SheetDescription>About this file.</SheetDescription>
        </SheetContent>
      </Sheet>,
    );
    expect(document.querySelector('[role=dialog]')).not.toBeNull();
    expect(await axeViolations()).toEqual([]);
  });

  it('dropdown menu, open', async () => {
    await mount(
      <DropdownMenu open onOpenChange={() => {}}>
        <DropdownMenuTrigger render={<Button />}>Actions</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Rename</DropdownMenuItem>
          <DropdownMenuItem>Delete</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    expect(document.querySelectorAll('[role=menuitem]').length).toBe(2);
    expect(await axeViolations()).toEqual([]);
  });

  it('tabs', async () => {
    await mount(
      <Tabs defaultValue="a">
        <TabsList>
          <TabsTrigger value="a">Members</TabsTrigger>
          <TabsTrigger value="b">Usage</TabsTrigger>
        </TabsList>
        <TabsContent value="a">Members list</TabsContent>
        <TabsContent value="b">Usage chart</TabsContent>
      </Tabs>,
    );
    expect(await axeViolations()).toEqual([]);
  });

  it('checkbox with a label', async () => {
    await mount(<label><Checkbox /> Remember me</label>);
    expect(await axeViolations()).toEqual([]);
  });

  it('switch, as the settings pages build it (there is no ui/switch primitive)', async () => {
    await mount(<button type="button" role="switch" aria-checked="true" aria-label="Email notifications" />);
    expect(await axeViolations()).toEqual([]);
  });

  it('progress: labelled, with a spoken value', async () => {
    await mount(<Progress value={40} label="Storage" valueText="2 GB / 5 GB" />);
    const bar = document.querySelector('[role=progressbar]')!;
    expect(bar.getAttribute('aria-label')).toBe('Storage');
    expect(bar.getAttribute('aria-valuetext')).toBe('2 GB / 5 GB');
    expect(await axeViolations()).toEqual([]);
  });

  it('progress without a name warns once in development', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await mount(<Progress value={10} />);
    expect(warn.mock.calls.some(([m]) => String(m).includes('<Progress> needs a label'))).toBe(true);
    warn.mockRestore();
  });
});
