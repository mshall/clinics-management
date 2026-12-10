import { useEffect, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { CommandPalette, type Command } from "@/brand/cards/ShellKit";

/**
 * Screen search (Ctrl/Cmd+Shift+K; Ctrl/Cmd+K stays patient search). The commands are the links the sidebar is
 * showing this person, read from the DOM, so no permission rule is repeated here. Also names collapsed icons.
 */
export function NavPalette({ nav }: { nav: RefObject<HTMLElement | null> }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [commands, setCommands] = useState<Command[]>([]);
  useEffect(() => {
    const root = nav.current;
    if (!root) return;
    const read = () => {
      const seen = new Map<string, Command>();
      for (const a of root.querySelectorAll<HTMLAnchorElement>("nav a[href]")) {
        const href = a.getAttribute("href") ?? "";
        const label = a.textContent?.trim() ?? "";
        if (!href.startsWith("/") || !label) continue;
        a.title = label;
        seen.set(href, { id: href, label, run: () => void navigate(href) });
      }
      setCommands([...seen.values()]);
    };
    read();
    const watch = new MutationObserver(read);
    watch.observe(root, { childList: true, subtree: true, characterData: true });
    return () => watch.disconnect();
  }, [nav, navigate]);
  return <CommandPalette shift commands={commands} labels={{ title: t("shell.palette"), placeholder: t("shell.paletteHint"), empty: t("shell.paletteEmpty") }} />;
}
