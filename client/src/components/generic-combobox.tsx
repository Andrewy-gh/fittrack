import { type KeyboardEvent, useRef, useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { useMediaQuery } from "@/hooks/use-media-query";
import { getDisplayMode } from "@/hooks/use-display-mode";
import { Button } from "@/components/ui/button";
import {
  CommandAddItem,
  type CommandItemTouchHandlers,
} from "@/components/ui/command-add-item";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  activateTouchTap,
  beginTouchTapTracking,
  cancelTouchTapTracking,
  shouldSuppressTouchClick,
  updateTouchTapTracking,
} from "@/lib/touch-activation";
import { useVisualViewportBounds } from "@/components/ui/use-visual-viewport";
import { cn } from "@/lib/utils";

interface ComboboxProps<T extends { name: string }> {
  /** Array of options to display in the combobox */
  options: T[];
  /** The currently selected option's name */
  selected: string;
  /** Additional CSS classes to apply to the trigger button */
  className?: string;
  /** Accessible label for the combobox trigger */
  ariaLabel?: string;
  /** Accessible label for the search input */
  inputAriaLabel?: string;
  /** Placeholder text to display in the search input */
  searchPlaceholder?: string;
  /** Placeholder text to display when no option is selected */
  placeholder?: string;
  /** Whether the combobox is disabled */
  disabled?: boolean;
  /** Callback function called when an option is selected */
  onChange: (option: T) => void;
  /** Callback function called when a new option is created */
  onCreate?: (label: string) => void;
  /** Optional validation for newly entered values; invalid drafts stay editable. */
  validateCreate?: (label: string) => string | undefined;
}

function GenericList<T extends { name: string }>({
  options,
  selected,
  query,
  setQuery,
  canCreate,
  allowCreate,
  setOpen,
  onChange,
  onCreate,
  inputAriaLabel,
  searchPlaceholder,
  touchEnabled,
  createError,
}: {
  options: T[];
  selected: string;
  query: string;
  setQuery: (query: string) => void;
  canCreate: boolean;
  allowCreate: boolean;
  setOpen: (open: boolean) => void;
  onChange: (option: T) => void;
  onCreate?: (label: string) => void;
  inputAriaLabel?: string;
  searchPlaceholder?: string;
  touchEnabled: boolean;
  createError?: string;
}) {
  function handleSelect(option: T) {
    onChange(option);
    setOpen(false);
    setQuery("");
  }

  function handleCreate() {
    if (onCreate && query && canCreate) {
      onCreate(query);
      setOpen(false);
      setQuery("");
    }
  }

  const touchActivationHandlers = touchEnabled
    ? ({
        onClickCapture: (event) => {
          if (!shouldSuppressTouchClick(event.currentTarget, event.timeStamp)) {
            return;
          }

          event.preventDefault();
          event.stopPropagation();
        },
        onTouchStart: (event) => {
          beginTouchTapTracking(event.currentTarget, event);
        },
        onTouchMove: (event) => {
          updateTouchTapTracking(event.currentTarget, event);
        },
        onTouchCancel: (event) => {
          cancelTouchTapTracking(event.currentTarget);
        },
        onTouchEnd: (event) => {
          activateTouchTap(event.currentTarget, event);
        },
      } satisfies CommandItemTouchHandlers)
    : undefined;

  return (
    <Command
      label={inputAriaLabel ?? "Search options"}
      filter={(value, search) => {
        const v = value.toLowerCase();
        const s = search.toLowerCase();
        if (v.includes(s)) return 1;
        return 0;
      }}
      className="pb-4"
    >
      <CommandInput
        aria-label={inputAriaLabel}
        aria-invalid={Boolean(createError)}
        placeholder={searchPlaceholder ?? "Search options..."}
        value={query}
        onValueChange={(value: string) => setQuery(value)}
        onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
          // Enter confirming an IME conversion must not select the highlighted option.
          if (
            event.key === "Enter" &&
            (event.nativeEvent.isComposing || event.keyCode === 229)
          ) {
            event.preventDefault();
          }
        }}
      />
      {createError && (
        <p
          role="alert"
          className="px-3 py-2 text-sm text-destructive"
        >
          {createError}
        </p>
      )}
      <CommandList>
        <CommandEmpty className="py-3 text-center text-sm text-muted-foreground">
          No matching options available
        </CommandEmpty>
        <CommandGroup className="p-1">
          {/* No options and no query */}
          {options.length === 0 && !query && (
            <div className="py-1.5 pl-8 space-y-1">
              <p>No items</p>
              {allowCreate ? (
                <p>Enter a value to create a new one</p>
              ) : (
                <p>No matching options available</p>
              )}
            </div>
          )}
          {/* Create option - registered in cmdk so Arrow keys and Enter from search work */}
          {allowCreate && canCreate && query && (
            <CommandAddItem
              query={query}
              onCreate={handleCreate}
              touchActivationHandlers={touchActivationHandlers}
            />
          )}
          {/* Select options */}
          {options.map((option) => (
            <CommandItem
              key={option.name} // Use name as key
              value={option.name}
              tabIndex={0}
              onSelect={() => handleSelect(option)}
              onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
                if (event.key === "Enter") {
                  event.stopPropagation();
                  handleSelect(option);
                }
              }}
              {...touchActivationHandlers}
              className={cn(
                "cursor-pointer focus-visible:bg-accent focus-visible:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring",
                touchEnabled && "touch-manipulation",
              )}
            >
              <Check
                className={cn(
                  "mr-2 h-4 w-4 min-h-4 min-w-4",
                  selected === option.name ? "opacity-100" : "opacity-0",
                )}
              />
              {option.name}
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </Command>
  );
}

/** Renders a searchable combobox with optional option creation. */
export function GenericCombobox<T extends { name: string }>({
  options,
  selected,
  className,
  ariaLabel,
  inputAriaLabel,
  searchPlaceholder,
  placeholder,
  disabled,
  onChange,
  onCreate,
  validateCreate,
}: ComboboxProps<T>) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const isDesktop = useMediaQuery("(min-width: 768px)");
  // Vaul also handles focus scroll protection in the installed app.
  const standalone = getDisplayMode() === "pwa";
  const viewport = useVisualViewportBounds(open && !isDesktop && !standalone);
  const sheetRef = useRef<HTMLDivElement>(null);
  const allowCreate = Boolean(onCreate);
  const createError = onCreate ? validateCreate?.(query) : undefined;
  const queryExists = options.some((option) => option.name === query);
  const canCreate = Boolean(onCreate && query && !queryExists && !createError);

  const triggerButton = (
    <Button
      type="button"
      variant="outline"
      role="combobox"
      aria-label={ariaLabel}
      disabled={disabled ?? false}
      aria-expanded={open}
      className={cn("w-full justify-between font-normal", className)}
    >
      {selected && selected.length > 0 ? (
        <div className="truncate">
          {options.find((item) => item.name === selected)?.name}
        </div>
      ) : (
        <div>{placeholder ?? "Select an option..."}</div>
      )}
      <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
    </Button>
  );

  const list = (
    <GenericList
      options={options}
      selected={selected}
      query={query}
      setQuery={setQuery}
      canCreate={canCreate}
      createError={createError}
      allowCreate={allowCreate}
      setOpen={setOpen}
      onChange={onChange}
      onCreate={onCreate}
      inputAriaLabel={inputAriaLabel}
      searchPlaceholder={searchPlaceholder}
      touchEnabled={!isDesktop}
    />
  );

  if (isDesktop) {
    return (
      <Popover
        open={open}
        onOpenChange={setOpen}
      >
        <PopoverTrigger asChild>{triggerButton}</PopoverTrigger>
        <PopoverContent
          className="w-full p-0"
          align="start"
        >
          {list}
        </PopoverContent>
      </Popover>
    );
  }

  return (
    <Drawer
      repositionInputs={standalone}
      open={open}
      onOpenChange={setOpen}
    >
      <DrawerTrigger asChild>{triggerButton}</DrawerTrigger>
      <DrawerContent
        ref={sheetRef}
        // Safari can pan after resizing. Vaul only listens for resize.
        style={
          viewport
            ? {
                bottom: viewport.bottomInset,
                maxHeight: viewport.bottom - viewport.top,
              }
            : undefined
        }
        onOpenAutoFocus={(event) => {
          // Focus the sheet itself so touch users don't get the keyboard on open.
          event.preventDefault();
          sheetRef.current?.focus();
        }}
      >
        <DrawerTitle className="sr-only">
          {ariaLabel ?? placeholder ?? "Select an option"}
        </DrawerTitle>
        <DrawerDescription className="sr-only">
          Search and select an option.
        </DrawerDescription>
        <div className="mt-4 flex min-h-0 flex-col [&_[data-slot=command-input-wrapper]]:shrink-0">
          {list}
        </div>
      </DrawerContent>
    </Drawer>
  );
}
