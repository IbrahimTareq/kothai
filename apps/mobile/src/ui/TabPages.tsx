import { router, type Href } from 'expo-router'
import { TabSlot, useTabTrigger } from 'expo-router/ui'
import { Page, Pager } from './Pager'

export function TabPages({ tabs, active }: { tabs: readonly { name: string; href: Href }[]; active: number }) {
  const { switchTab } = useTabTrigger({ name: tabs[0].name })
  return (
    <Pager
      count={tabs.length}
      active={active}
      // The router builds a tab the first time it is chosen, and a swipe shows it
      // before that: the first one pulled in an empty page.
      onBegin={page => {
        for (const next of [tabs[page - 1], tabs[page + 1]]) if (next) router.prefetch(next.href)
      }}
      onTurn={page => switchTab(tabs[page].name, {})}
    >
      {at => (
        <TabSlot
          // Detached, a neighbour is not drawn: a swipe pulled in an empty page.
          detachInactiveScreens={false}
          renderFn={(screen, { isFocused }) => (
            <Page
              key={screen.route.key}
              page={tabs.findIndex(t => t.name === screen.route.name)}
              at={at}
              focused={isFocused}
            >
              {screen.render()}
            </Page>
          )}
        />
      )}
    </Pager>
  )
}
