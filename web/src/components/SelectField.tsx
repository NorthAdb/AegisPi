import { Children, isValidElement, useId, useRef, useState, useLayoutEffect, type ButtonHTMLAttributes, type ReactNode } from "react";

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onChange"> & {
  onChange: (event: { target: { value: string } }) => void;
};

export function SelectField({ children, className, value, name, onChange, disabled, ...props }: Props) {
  const choices = Children.toArray(children).flatMap(child =>
    isValidElement<{ value?: string; children: ReactNode; disabled?: boolean }>(child) && !child.props.disabled
      ? [{ value: String(child.props.value ?? child.props.children), label: child.props.children }] : []);
  const selected = Math.max(0, choices.findIndex(option => option.value === String(value)));
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(-1);
  const open = active >= 0;
  function close() {
    menu.current?.hidePopover();
    setActive(-1);
  }
  function choose(index: number) {
    const choice = choices[index];
    close();
    if (choice && !disabled) onChange({ target: { value: choice.value } });
  }
  useLayoutEffect(() => {
    if (!open) return;
    const box = menu.current!, trigger = button.current!;
    if (disabled || !choices.length) { close(); return; }
    function position() {
      const rect = trigger.getBoundingClientRect();
      const width = Math.min(innerWidth - 16, Math.max(180, rect.width));
      const above = innerHeight - rect.bottom < 240 && rect.top > innerHeight - rect.bottom;
      Object.assign(box.style, {
        width: width + "px", left: Math.max(8, Math.min(rect.left, innerWidth - width - 8)) + "px",
        maxHeight: Math.min(320, (above ? rect.top : innerHeight - rect.bottom) - 12) + "px",
        top: above ? "auto" : rect.bottom + 4 + "px", bottom: above ? innerHeight - rect.top + 4 + "px" : "auto",
      });
    }
    position();
    box.showPopover();
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [open, disabled, choices.length]);
  useLayoutEffect(() => { menu.current?.children[active]?.scrollIntoView({ block: "nearest" }); }, [active]);
  return <>
    {name && <input type="hidden" name={name} disabled={disabled} value={value} />}
    <button {...props} ref={button} type="button" value={value} disabled={disabled || !choices.length}
      className={"select-field " + (className ?? "")} role="combobox" aria-haspopup="listbox"
      aria-expanded={open} aria-controls={id} aria-activedescendant={open ? id + active : undefined}
      onBlur={close} onClick={event => {
        event.currentTarget.focus();
        if (open) close(); else setActive(selected);
      }}
      onKeyDown={event => {
        const key = event.key;
        if (!["ArrowDown", "ArrowUp", "Home", "End", "Escape", "Enter", " "].includes(key) || key === "Escape" && !open) return;
        event.preventDefault();
        event.stopPropagation();
        if (key === "Escape") return close();
        if (key === "Enter" || key === " ") return open ? choose(active) : setActive(selected);
        const last = choices.length - 1;
        const next = key === "Home" ? 0 : key === "End" ? last :
          Math.min(last, Math.max(0, (open ? active : selected) + (key === "ArrowDown" ? 1 : -1)));
        if (open) setActive(next); else choose(next);
      }}><span>{choices[selected]?.label}</span></button>
    <div id={id} ref={menu} role="listbox" popover="manual" className="field-options"
      onMouseDown={event => event.preventDefault()} onClick={event => event.preventDefault()}>
      {open && choices.map((option, i) => <div role="option" data-value={option.value} key={option.value} id={id + i}
        data-active={i === active} aria-selected={selected === i} onClick={() => choose(i)}>{option.label}</div>)}
    </div>
  </>;
}
