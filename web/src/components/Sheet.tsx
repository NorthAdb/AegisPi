import { useSyncExternalStore, type ReactNode } from "react";
import { Drawer } from "@earendil-works/elanor-react";
import { CloseIcon } from "@earendil-works/elanor-icons-react/close";

const phone = matchMedia("(max-width: 699px)");
function subscribe(listener: () => void) {
  phone.addEventListener("change", listener);
  return () => phone.removeEventListener("change", listener);
}
export function usePhoneLayout() {
  return useSyncExternalStore(subscribe, () => phone.matches);
}

export function Sheet({ title, open, onClose, children, leading, closeLabel, closeDataAction }: {
  title: string; open: boolean; onClose: () => void; children: ReactNode;
  leading?: ReactNode; closeLabel?: string; closeDataAction?: string;
}) {
  return (
    <Drawer.Root open={open} swipeDirection="down" onOpenChange={(next) => { if (!next) onClose(); }}>
      <Drawer.Portal>
        <Drawer.Backdrop className="sheet-backdrop" />
        <Drawer.Viewport className="sheet-viewport">
          <Drawer.Popup className="console-sheet" aria-modal="true">
            <div className="sheet-grip" aria-hidden="true" />
            <header className="panel-heading">
              {leading}
              <Drawer.Title>{title}</Drawer.Title>
              <Drawer.Close className="panel-close" data-action={closeDataAction} aria-label={closeLabel ?? `关闭${title}`}><CloseIcon /></Drawer.Close>
            </header>
            <Drawer.Content className="sheet-body">{children}</Drawer.Content>
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
