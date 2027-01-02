import { type LayoutProps, useLive } from "@matter/sdk/window";
import { SidebarLayout, useInHand, useSidebar } from "@matter/ui";
import { type ComponentProps, createContext, type ReactNode, useState } from "react";
import { pdfService } from "../../src/service.js";
import { LibraryPlace } from "../LibraryView.js";
import type { views } from "../views.js";
import { NoteDock } from "./NoteDock.js";

/** Where the open document draws its comments: the page beside it. */
export const EndPageContext = createContext<HTMLElement | null>(null);

/** PDF in the hand: the library is a page that stays, a document the page over
 * it, and its comments the page beside that. At the desk each place is the
 * window, as it draws itself. */
export function HandLayout({ client, place, children }: LayoutProps<typeof views>) {
  const [end, setEnd] = useState<HTMLElement | null>(null);
  const { documents } = useLive(pdfService.state);
  if (!useInHand()) return children;
  const doc =
    place.view === "review" ? documents.find(({ id }) => id === place.params.id) : undefined;
  const library = <Behind client={client} params={place.view === "library" ? place.params : {}} />;
  const item = <Item list={place.view === "library"}>{children}</Item>;
  return (
    <EndPageContext.Provider value={end}>
      {place.view === "review" ? (
        <SidebarLayout
          sidebar={library}
          endPanel={
            <>
              <div ref={setEnd} />
              {doc && <NoteDock key={doc.id} doc={doc} version={place.params.version} />}
            </>
          }
          endPanelLabel="Comments"
          endPanelIcon="conversation"
        >
          {item}
        </SidebarLayout>
      ) : (
        <SidebarLayout sidebar={library}>{item}</SidebarLayout>
      )}
    </EndPageContext.Provider>
  );
}

/** The library, which hears what its place asks (`Item` does where it draws it), and whether a
 * document is open over it. */
function Behind({ client, params }: ComponentProps<typeof LibraryPlace>) {
  const { collapsed } = useSidebar();
  return <LibraryPlace client={client} params={collapsed ? {} : params} behind={collapsed} />;
}

/** The page over the library. With no document picked it has nothing, but for
 * a window opened at the library itself, which draws it there. */
function Item({ list, children }: { list: boolean; children: ReactNode }) {
  const { collapsed } = useSidebar();
  return list && !collapsed ? null : children;
}
