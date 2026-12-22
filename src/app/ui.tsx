import { forwardRef, useImperativeHandle, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type KeyboardEvent, type ReactElement, type ReactNode, type SyntheticEvent, type TouchEvent } from 'react';
import { ContextMenu as BaseContextMenu } from '@base-ui/react/context-menu';
import { Dialog as BaseDialog } from '@base-ui/react/dialog';
import { Drawer as BaseDrawer } from '@base-ui/react/drawer';
import { Menu as BaseMenu } from '@base-ui/react/menu';
import { Slider as BaseSlider } from '@base-ui/react/slider';
import { Switch as BaseSwitch } from '@base-ui/react/switch';
import { cva, type VariantProps } from 'class-variance-authority';
import { twMerge } from 'tailwind-merge';
import { Check, MoreHorizontal, Search, X } from 'lucide-react';
import { NARROW_QUERY } from '../ui/breakpoints';
import { useKeyboardInset, useMediaQuery } from './hooks';
import { GlassSegmented, GlassSegmentedItem } from '@moerat/liquid-glass/react';
import { formatShortcut, shortcutAria } from './shortcuts';

const appleKeyboard = /Mac|iPhone|iPad/.test(navigator.platform);
export const shortcutLabel = (keys: string) => formatShortcut(keys, appleKeyboard);

export function cn(...inputs: (string | false | null | undefined)[]) {
  return twMerge(inputs.filter((x): x is string => typeof x === 'string' && x.length > 0).join(' '));
}

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg text-[13px] font-medium transition-colors select-none outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:pointer-events-none disabled:opacity-40 cursor-pointer shrink-0',
  {
    variants: {
      variant: {
        default:
          'border border-[var(--border)] bg-[var(--control)] text-[var(--foreground)] shadow-[var(--control-shadow)] hover:bg-[var(--control-hover)] active:scale-[0.98]',
        primary:
          'rounded-full bg-[var(--accent)] text-[var(--accent-foreground)] shadow-[inset_0_1px_rgb(255_255_255/18%),0_1px_2px_rgb(0_0_0/20%)] hover:brightness-110 active:scale-[0.98]',
        ghost:
          'text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)]',
        destructive:
          'border border-[color-mix(in_srgb,var(--destructive)_35%,transparent)] bg-[color-mix(in_srgb,var(--destructive)_12%,transparent)] text-[var(--destructive)] hover:bg-[color-mix(in_srgb,var(--destructive)_20%,transparent)]',
      },
      size: {
        sm: 'h-7 px-2.5 text-[12px] pointer-coarse:h-11 pointer-coarse:min-w-11 pointer-coarse:px-3 pointer-coarse:text-[13px]',
        md: 'h-8 px-3 text-[13px] pointer-coarse:h-11 pointer-coarse:min-w-11 pointer-coarse:px-3.5 pointer-coarse:text-[14px]',
        icon: 'size-8 p-0 pointer-coarse:size-11',
        'icon-sm': 'size-7 p-0 pointer-coarse:size-11',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'md',
    },
  },
);

interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  shortcut?: string;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant, size, type = 'button', shortcut, ...props },
  ref,
) {
  return <button
    ref={ref} type={type} data-variant={variant ?? 'default'} className={cn(buttonVariants({ variant, size }), className)}
    title={shortcut ? `${props['aria-label']} (${shortcutLabel(shortcut)})` : undefined}
    aria-keyshortcuts={shortcut ? shortcutAria(shortcut) : undefined}
    {...props}
  />;
});

/** A capsule of icon buttons floating over the page. */
export const GlassGroup = ({ children }: { children: ReactNode }) => (
  <div className="glass inline-flex shrink-0 items-center gap-0.5 rounded-full p-0.5 [&_button]:rounded-full">{children}</div>
);

export function handleChoiceKeys(e: KeyboardEvent<HTMLElement>) {
  if (!(e.target instanceof HTMLButtonElement)) return;
  const role = e.target.getAttribute('role');
  if (role !== 'radio' && role !== 'tab') return;
  const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>(`button[role="${role}"]:enabled`));
  const at = buttons.indexOf(e.target);
  const key = e.key;
  const move = key === 'ArrowRight' || key === 'ArrowDown' ? 1 : key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 0;
  if (!move && key !== 'Home' && key !== 'End') return;
  const next = buttons[key === 'Home' ? 0 : key === 'End' ? buttons.length - 1 : (at + move + buttons.length) % buttons.length];
  e.preventDefault();
  next?.focus();
  next?.click();
}

/** Wrap before the browser can reach the portal's focus guards or the page behind it. */
export function wrapDialogTab(e: KeyboardEvent<HTMLElement>) {
  if (e.key !== 'Tab' || e.defaultPrevented || !(e.target instanceof Element) || e.target.closest('[role=dialog]') !== e.currentTarget) return;
  const stops = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(
    'button:enabled, input:enabled, select:enabled, textarea:enabled, a[href], [tabindex="0"]',
  )).filter((el) => el.tabIndex >= 0 && el.getClientRects().length && !el.closest('[inert], [aria-hidden="true"]'));
  const first = stops[0], last = stops.at(-1);
  const at = document.activeElement;
  if (at !== e.currentTarget && at !== (e.shiftKey ? first : last)) return;
  e.preventDefault();
  (e.shiftKey ? last : first)?.focus();
}

export function Segmented({
  items,
  value,
  onValueChange,
  'aria-label': ariaLabel,
  className,
  itemClassName,
  slide,
}: {
  items: { value: string; label: ReactNode }[];
  value: string;
  onValueChange: (value: string) => void;
  'aria-label': string;
  className?: string;
  itemClassName?: string;
  slide?: 'glass' | 'plain';
}) {
  const drag = useRef<{ id: number; x: number } | null>(null);
  const ignoreClick = useRef(false);
  if (slide === 'glass') return (
    <GlassSegmented kind="radio" aria-label={ariaLabel} value={value} onValueChange={onValueChange} tint="var(--glass-tint)" className={className}>
      {items.map((item) => <GlassSegmentedItem key={item.value} value={item.value} className={itemClassName}>{item.label}</GlassSegmentedItem>)}
    </GlassSegmented>
  );
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      onKeyDown={handleChoiceKeys}
      // A header switch can be dragged with reduced motion and High Contrast too.
      onPointerDown={slide && ((e) => {
        if (!e.isPrimary || e.button !== 0 || !(e.target instanceof Element)) return;
        const button = e.target.closest('button');
        if (!button) return;
        ignoreClick.current = false;
        drag.current = { id: e.pointerId, x: e.clientX };
        button.setPointerCapture(e.pointerId);
      })}
      onLostPointerCapture={(e) => { if (drag.current?.id === e.pointerId) drag.current = null; }}
      onPointerUp={slide && ((e) => {
        const start = drag.current;
        if (start?.id !== e.pointerId || Math.abs(e.clientX - start.x) < 4) return;
        ignoreClick.current = true;
        let best = Infinity, next = value;
        e.currentTarget.querySelectorAll('button').forEach((button, i) => {
          const box = button.getBoundingClientRect();
          const distance = Math.abs(e.clientX - box.left - box.width / 2);
          if (distance < best) { best = distance; next = items[i].value; }
        });
        if (next !== value) onValueChange(next);
      })}
      onClickCapture={(e) => {
        // WebKit may follow a swipe with a click on the starting button. Keyboard clicks have detail zero.
        if (!ignoreClick.current || !e.detail) return;
        ignoreClick.current = false;
        e.preventDefault();
        e.stopPropagation();
      }}
      className={cn(
        !itemClassName && 'inline-flex items-center gap-0.5 rounded-full border border-[var(--border)] bg-[var(--well)] p-0.5',
        !!slide && 'touch-pan-y',
        className,
      )}
    >
      {items.map((item) => {
        const active = item.value === value;
        return (
          <button
            key={item.value}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onValueChange(item.value)}
            className={itemClassName ?? cn(
              'inline-flex h-6.5 items-center justify-center gap-1 rounded-full px-2.5 text-[12px] font-medium transition-colors cursor-pointer select-none outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] pointer-coarse:h-8.5 pointer-coarse:px-3 pointer-coarse:text-[13px]',
              active
                ? 'bg-[var(--glass-pill)] text-[var(--foreground)] shadow-[0_1px_2px_rgb(0_0_0/18%)]'
                : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]',
            )}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

export function Switch({
  checked,
  onCheckedChange,
  'aria-label': ariaLabel,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  'aria-label': string;
}) {
  return (
    <BaseSwitch.Root
      checked={checked}
      onCheckedChange={onCheckedChange}
      aria-label={ariaLabel}
      className={cn(
        'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]',
        checked
          ? 'border-transparent bg-[var(--accent)]'
          : 'border-[var(--border-strong)] bg-[color-mix(in_srgb,var(--foreground)_14%,transparent)]',
      )}
    >
      <BaseSwitch.Thumb
        className={cn(
          'block size-3.5 rounded-full shadow-sm transition-transform duration-150',
          checked ? 'translate-x-[17px] bg-[var(--accent-foreground)]' : 'translate-x-[3px] bg-white',
        )}
      />
    </BaseSwitch.Root>
  );
}

export function Slider({
  value,
  min,
  max,
  step,
  onValueChange,
  onValueCommitted,
  'aria-label': ariaLabel,
}: {
  value: number;
  min: number;
  max: number;
  step: number;
  onValueChange: (value: number) => void;
  onValueCommitted?: (value: number) => void;
  'aria-label': string;
}) {
  const safeVal = Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min;
  return (
    <BaseSlider.Root
      value={safeVal}
      min={min}
      max={max}
      step={step}
      onValueChange={(v) => onValueChange(Array.isArray(v) ? v[0] : v)}
      onValueCommitted={(v) => onValueCommitted?.(Array.isArray(v) ? v[0] : v)}
      className="relative flex w-full select-none items-center"
    >
      <BaseSlider.Control className="flex w-full touch-none items-center cursor-pointer py-2 pointer-coarse:min-h-11">
        <BaseSlider.Track className="relative h-1.5 w-full rounded-full bg-[var(--track)]">
          <BaseSlider.Indicator className="h-full rounded-full bg-[var(--accent)]" />
          <BaseSlider.Thumb aria-label={ariaLabel} className="slider-thumb size-4 rounded-full border border-[var(--border-strong)] bg-white shadow-[0_1px_4px_rgb(0_0_0/35%)] transition-transform hover:scale-110 active:scale-115 outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] pointer-coarse:size-6" />
        </BaseSlider.Track>
      </BaseSlider.Control>
    </BaseSlider.Root>
  );
}

export function Stepper({
  value,
  min,
  max,
  onValueChange,
  'aria-label': ariaLabel,
}: {
  value: number;
  min: number;
  max: number;
  onValueChange: (value: number) => void;
  'aria-label': string;
}) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="inline-flex items-center overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--control)]"
    >
      <button
        type="button"
        aria-label={`Decrease ${ariaLabel}`}
        disabled={value <= min}
        onClick={() => onValueChange(Math.max(min, value - 1))}
        className="inline-flex h-7 w-7 items-center justify-center text-sm font-medium text-[var(--foreground)] hover:bg-[var(--control-hover)] disabled:opacity-35 cursor-pointer"
      >
        −
      </button>
      <span className="h-4 w-px bg-[var(--border)]" />
      <button
        type="button"
        aria-label={`Increase ${ariaLabel}`}
        disabled={value >= max}
        onClick={() => onValueChange(Math.min(max, value + 1))}
        className="inline-flex h-7 w-7 items-center justify-center text-sm font-medium text-[var(--foreground)] hover:bg-[var(--control-hover)] disabled:opacity-35 cursor-pointer"
      >
        +
      </button>
    </div>
  );
}

export const SearchField = forwardRef<
  HTMLInputElement,
  {
    value: string;
    onValueChange: (v: string) => void;
    placeholder?: string;
    'aria-label': string;
    onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>;
    className?: string;
    /** Extra attributes for the input itself, such as combobox roles. */
    inputProps?: InputHTMLAttributes<HTMLInputElement>;
  }
>(function SearchField({ value, onValueChange, placeholder, 'aria-label': ariaLabel, onKeyDown, className, inputProps }, ref) {
  const inputRef = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => inputRef.current!, []);
  return (
    <div
      className={cn(
        'dialog-field flex h-9 items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--input)] px-3 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--ring)]',
        className,
      )}
    >
      <Search className="size-4 shrink-0 text-[var(--muted-foreground)]" />
      <input
        {...inputProps}
        ref={inputRef}
        type="text"
        value={value}
        placeholder={placeholder}
        aria-label={ariaLabel}
        onChange={(e) => onValueChange(e.target.value)}
        onKeyDown={onKeyDown}
        className="w-full min-w-0 bg-transparent text-[14px] sm:text-[13px] text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] outline-none"
      />
      {value && (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => { onValueChange(''); inputRef.current?.focus(); }}
          className="inline-flex size-5 items-center justify-center rounded-md text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] cursor-pointer"
        >
          <X className="size-3.5" />
        </button>
      )}
    </div>
  );
});

export type MenuEntry =
  | { label: string; icon?: ReactNode; onSelect?: () => void; destructive?: boolean; disabled?: boolean; shortcut?: string; checked?: boolean }
  | 'separator';

function MenuPopup({ items }: { items: MenuEntry[] }) {
  return (
    <BaseMenu.Popup className="glass-thick dropdown-glass max-h-[min(var(--available-height),calc(100dvh-80px))] min-w-[196px] overflow-y-auto overscroll-contain rounded-[var(--glass-radius)] p-1.5 text-[13px] outline-none">
      {items.map((item, idx) => {
        if (item === 'separator') return <BaseMenu.Separator key={`sep-${idx}`} className="my-1 h-px bg-[var(--border)]" />;
        const className = cn(
              'flex items-center gap-2 rounded-[12px] px-2.5 py-1.5 text-[13px] font-medium outline-none cursor-pointer select-none data-[disabled]:opacity-40 data-[disabled]:pointer-events-none pointer-coarse:min-h-11 pointer-coarse:px-3 pointer-coarse:py-2.5 pointer-coarse:text-[15px]',
              item.destructive
                ? 'text-[var(--destructive)] data-[highlighted]:bg-[color-mix(in_srgb,var(--destructive)_14%,transparent)]'
                : 'text-[var(--foreground)] data-[highlighted]:bg-[var(--muted)]',
        );
        const key = `${item.label}-${idx}`;
        if (item.checked !== undefined) return (
          <BaseMenu.CheckboxItem key={key} checked={item.checked} onCheckedChange={item.onSelect} closeOnClick={false} className={className} title={item.label}>
            <span className="grid size-4 shrink-0 place-items-center">
              <BaseMenu.CheckboxItemIndicator><Check className="size-3.5" /></BaseMenu.CheckboxItemIndicator>
            </span>
            <span className="max-w-[260px] truncate">{item.label}</span>
          </BaseMenu.CheckboxItem>
        );
        return (
          <BaseMenu.Item key={key} disabled={item.disabled} onClick={item.onSelect} className={className}
            aria-keyshortcuts={item.shortcut ? shortcutAria(item.shortcut) : undefined}>
            {item.icon && <span className="inline-flex size-4 items-center justify-center opacity-75">{item.icon}</span>}
            <span>{item.label}</span>
            {item.shortcut && <span aria-hidden="true" className="ml-auto pl-3 text-[11px] text-[var(--muted-foreground)]">{shortcutLabel(item.shortcut)}</span>}
          </BaseMenu.Item>
        );
      })}
    </BaseMenu.Popup>
  );
}

/** The parts of a card that a right click or a held finger already means something to. */
const OWN_GESTURE = 'input, textarea, a, [role="slider"], .row-slider, .row-actions, .ph-actions';

/** Opens a menu where its child is right-clicked, or held on a touch screen. */
export function ContextMenu({ items, children }: { items: MenuEntry[]; children: ReactElement }) {
  const leave = (e: SyntheticEvent & { preventBaseUIHandler: () => void }) => {
    if (!(e.target instanceof Element) || !e.target.closest(OWN_GESTURE)) return;
    e.preventBaseUIHandler();
    // The library also cancels the browser's own menu from the document, and a text field needs that one to paste.
    e.stopPropagation();
  };
  // Letting go of a hold is also a click. It would press the line, and close the menu as a press outside it.
  const letGo = (e: TouchEvent<HTMLElement>) => { if (e.currentTarget.hasAttribute('data-popup-open')) e.preventDefault(); };
  return (
    <BaseContextMenu.Root>
      <BaseContextMenu.Trigger render={children} onContextMenu={leave} onTouchStart={leave} onTouchEnd={letGo} />
      <BaseContextMenu.Portal>
        <BaseContextMenu.Positioner className="z-50 outline-none">
          <MenuPopup items={items} />
        </BaseContextMenu.Positioner>
      </BaseContextMenu.Portal>
    </BaseContextMenu.Root>
  );
}

export function Menu({
  items,
  'aria-label': ariaLabel,
  trigger,
  triggerClassName,
  triggerRef,
}: {
  items: MenuEntry[];
  'aria-label': string;
  trigger?: ReactNode;
  /** The trigger's whole look, where it isn't the round icon button. */
  triggerClassName?: string;
  triggerRef?: React.Ref<HTMLButtonElement>;
}) {
  return (
    <BaseMenu.Root>
      <BaseMenu.Trigger
        ref={triggerRef}
        aria-label={ariaLabel}
        className={triggerClassName ?? cn(buttonVariants({ variant: 'default', size: 'icon' }), 'glass rounded-full')}
      >
        {trigger ?? <MoreHorizontal className="size-4" />}
      </BaseMenu.Trigger>
      <BaseMenu.Portal>
        <BaseMenu.Positioner sideOffset={6} align="end" className="z-50 outline-none">
          <MenuPopup items={items} />
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
}

export function Modal({
  open,
  onOpenChange,
  title,
  description,
  action,
  footer,
  initialFocus,
  finalFocus,
  maxWidth = 'max-w-[520px]',
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  footer?: ReactNode;
  initialFocus?: React.RefObject<HTMLElement | null>;
  finalFocus?: BaseDialog.Popup.Props['finalFocus'];
  maxWidth?: string;
  children?: ReactNode;
}) {
  const keyboardInset = useKeyboardInset();
  const narrow = useMediaQuery(NARROW_QUERY);
  // An open dialog keeps its form when the window is resized, so what is typed in it survives.
  const [phone, setPhone] = useState(narrow);
  if (!open && phone !== narrow) setPhone(narrow);
  const Kit = phone ? BaseDrawer : BaseDialog;
  const sheet = useRef<HTMLDivElement>(null);
  const popup = {
    // A drawer would focus its own frame. A finger wants that, and a keyboard wants the first control, as in a dialog.
    initialFocus: initialFocus ?? (phone ? (how: string) => how !== 'touch' || sheet.current : undefined),
    finalFocus, onKeyDown: wrapDialogTab,
    style: { '--keyboard-inset': `${keyboardInset}px` } as React.CSSProperties,
  };
  const body = (
    <>
      <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-4 py-3">
        <div className="min-w-0">
          <Kit.Title className="truncate text-[14.5px] font-semibold tracking-[-0.015em] text-[var(--foreground)]">
            {title}
          </Kit.Title>
          {description && (
            <Kit.Description className="mt-0.5 text-[12px] text-[var(--muted-foreground)] [overflow-wrap:anywhere]">
              {description}
            </Kit.Description>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {action}
          <Kit.Close
            aria-label="Close"
            className={cn(buttonVariants({ variant: 'ghost', size: 'icon-sm' }))}
          >
            <X className="size-4" />
          </Kit.Close>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">{children}</div>

      {footer && (
        <div className="flex items-center justify-end gap-2 border-t border-[var(--border)] px-4 py-3">
          {footer}
        </div>
      )}
    </>
  );
  if (phone) return (
    <BaseDrawer.Root open={open} onOpenChange={onOpenChange} swipeDirection="down">
      <BaseDrawer.Portal>
        <BaseDrawer.Backdrop className="dialog-backdrop fixed inset-0 z-50" />
        <BaseDrawer.Viewport className="fixed inset-0 z-50">
          <BaseDrawer.Popup ref={sheet} {...popup} className={cn('glass-thick dialog-glass dialog-sheet flex flex-col overflow-hidden outline-none', maxWidth)}>
            <div className="dialog-grabber" aria-hidden="true" />
            {body}
          </BaseDrawer.Popup>
        </BaseDrawer.Viewport>
      </BaseDrawer.Portal>
    </BaseDrawer.Root>
  );
  return (
    <BaseDialog.Root open={open} onOpenChange={onOpenChange}>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="dialog-backdrop fixed inset-0 z-50" />
        <BaseDialog.Popup
          {...popup}
          className={cn(
            'glass-thick dialog-glass dialog-viewport fixed z-50 flex -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-[var(--glass-panel-radius)] outline-none',
            maxWidth,
          )}
        >
          {body}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}
