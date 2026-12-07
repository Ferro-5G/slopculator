import { forwardRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react';
import { Dialog as BaseDialog } from '@base-ui/react/dialog';
import { Menu as BaseMenu } from '@base-ui/react/menu';
import { Slider as BaseSlider } from '@base-ui/react/slider';
import { Switch as BaseSwitch } from '@base-ui/react/switch';
import { cva, type VariantProps } from 'class-variance-authority';
import { twMerge } from 'tailwind-merge';
import { MoreHorizontal, Search, X } from 'lucide-react';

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
          'bg-[var(--accent)] text-[var(--accent-foreground)] shadow-[inset_0_1px_rgb(255_255_255/18%),0_1px_2px_rgb(0_0_0/20%)] hover:brightness-110 active:scale-[0.98]',
        ghost:
          'text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)]',
        destructive:
          'border border-[color-mix(in_srgb,var(--destructive)_35%,transparent)] bg-[color-mix(in_srgb,var(--destructive)_12%,transparent)] text-[var(--destructive)] hover:bg-[color-mix(in_srgb,var(--destructive)_20%,transparent)]',
      },
      size: {
        sm: 'h-7 px-2.5 text-[12px]',
        md: 'h-8 px-3 text-[13px]',
        icon: 'size-8 p-0',
        'icon-sm': 'size-7 p-0',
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
    VariantProps<typeof buttonVariants> {}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant, size, type = 'button', ...props },
  ref,
) {
  return <button ref={ref} type={type} className={cn(buttonVariants({ variant, size }), className)} {...props} />;
});

export function Segmented({
  items,
  value,
  onValueChange,
  'aria-label': ariaLabel,
  className,
}: {
  items: { value: string; label: ReactNode }[];
  value: string;
  onValueChange: (value: string) => void;
  'aria-label': string;
  className?: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={cn(
        'inline-flex items-center gap-0.5 rounded-lg border border-[var(--border)] bg-[var(--well)] p-0.5',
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
            onClick={() => onValueChange(item.value)}
            className={cn(
              'inline-flex h-6.5 items-center justify-center gap-1 rounded-[6px] px-2.5 text-[12px] font-medium transition-colors cursor-pointer select-none',
              active
                ? 'bg-[var(--control-active)] text-[var(--foreground)] shadow-[0_1px_2px_rgb(0_0_0/14%)]'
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
          'block size-3.5 rounded-full bg-white shadow-sm transition-transform duration-150',
          checked ? 'translate-x-[17px]' : 'translate-x-[3px]',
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
      className="relative flex w-full touch-none select-none items-center py-2"
    >
      <BaseSlider.Control className="flex w-full items-center cursor-pointer">
        <BaseSlider.Track className="relative h-1.5 w-full rounded-full bg-[var(--well)]">
          <BaseSlider.Indicator className="h-full rounded-full bg-[var(--accent)]" />
          <BaseSlider.Thumb aria-label={ariaLabel} className="size-4 rounded-full border border-[var(--border-strong)] bg-white shadow-[0_1px_4px_rgb(0_0_0/35%)] transition-transform hover:scale-110 active:scale-115 outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]" />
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
  return (
    <div
      className={cn(
        'flex h-9 items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--input)] px-3 focus-within:border-[var(--accent)] focus-within:ring-2 focus-within:ring-[color-mix(in_srgb,var(--accent)_20%,transparent)]',
        className,
      )}
    >
      <Search className="size-4 shrink-0 text-[var(--muted-foreground)]" />
      <input
        {...inputProps}
        ref={ref}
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
          onClick={() => onValueChange('')}
          className="inline-flex size-5 items-center justify-center rounded-md text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] cursor-pointer"
        >
          <X className="size-3.5" />
        </button>
      )}
    </div>
  );
});

type MenuEntry =
  | { label: string; icon?: ReactNode; onSelect?: () => void; destructive?: boolean; disabled?: boolean }
  | 'separator';

export function Menu({
  items,
  'aria-label': ariaLabel,
  trigger,
}: {
  items: MenuEntry[];
  'aria-label': string;
  trigger?: ReactNode;
}) {
  return (
    <BaseMenu.Root>
      <BaseMenu.Trigger
        aria-label={ariaLabel}
        className={cn(
          buttonVariants({ variant: 'default', size: 'icon' }),
        )}
      >
        {trigger ?? <MoreHorizontal className="size-4" />}
      </BaseMenu.Trigger>
      <BaseMenu.Portal>
        <BaseMenu.Positioner sideOffset={6} align="end" className="z-50 outline-none">
          <BaseMenu.Popup className="dropdown-glass min-w-[196px] rounded-xl p-1 text-[13px] outline-none">
            {items.map((item, idx) =>
              item === 'separator' ? (
                <BaseMenu.Separator key={`sep-${idx}`} className="my-1 h-px bg-[var(--border)]" />
              ) : (
                <BaseMenu.Item
                  key={`${item.label}-${idx}`}
                  disabled={item.disabled}
                  onClick={() => item.onSelect?.()}
                  className={cn(
                    'flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] font-medium outline-none cursor-pointer select-none data-[disabled]:opacity-40 data-[disabled]:pointer-events-none',
                    item.destructive
                      ? 'text-[var(--destructive)] data-[highlighted]:bg-[color-mix(in_srgb,var(--destructive)_14%,transparent)]'
                      : 'text-[var(--foreground)] data-[highlighted]:bg-[var(--muted)]',
                  )}
                >
                  {item.icon && <span className="inline-flex size-4 items-center justify-center opacity-75">{item.icon}</span>}
                  <span>{item.label}</span>
                </BaseMenu.Item>
              ),
            )}
          </BaseMenu.Popup>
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
  maxWidth?: string;
  children?: ReactNode;
}) {
  return (
    <BaseDialog.Root open={open} onOpenChange={onOpenChange}>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="dialog-backdrop fixed inset-0 z-50" />
        <BaseDialog.Popup
          initialFocus={initialFocus}
          className={cn(
            'dialog-glass fixed left-1/2 top-1/2 z-50 flex max-h-[85dvh] w-[calc(100vw-24px)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl border outline-none',
            maxWidth,
          )}
        >
          <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-4 py-3">
            <div className="min-w-0">
              <BaseDialog.Title className="truncate text-[14.5px] font-semibold tracking-[-0.015em] text-[var(--foreground)]">
                {title}
              </BaseDialog.Title>
              {description && (
                <BaseDialog.Description className="mt-0.5 text-[12px] text-[var(--muted-foreground)]">
                  {description}
                </BaseDialog.Description>
              )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {action}
              <BaseDialog.Close
                aria-label="Close"
                className={cn(buttonVariants({ variant: 'ghost', size: 'icon-sm' }))}
              >
                <X className="size-4" />
              </BaseDialog.Close>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-4">{children}</div>

          {footer && (
            <div className="flex items-center justify-end gap-2 border-t border-[var(--border)] px-4 py-3">
              {footer}
            </div>
          )}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}
