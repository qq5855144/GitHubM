export function getRouteScrollElement(): HTMLElement | null {
  const desktop = window.matchMedia?.('(min-width: 1024px)').matches;
  const selector = desktop ? '[data-route-scroll]' : '[data-route-scroll="viewport"]';
  return Array.from(document.querySelectorAll<HTMLElement>(selector))
    .find(element => !element.closest('[hidden]')) ?? null;
}

export function scrollRouteTo(top: number, behavior: ScrollBehavior = 'auto', element = getRouteScrollElement()) {
  if (element && !element.scrollTo) {
    element.scrollTop = top;
    return;
  }
  (element ?? window).scrollTo({ top, left: 0, behavior });
}
