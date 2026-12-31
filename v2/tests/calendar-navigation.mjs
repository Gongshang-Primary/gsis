export async function openCalendarMenu(page) {
  await page.getByRole('button', { name: 'Open Calendar menu', exact: true }).click();
  const menu = page.getByRole('dialog', { name: 'Calendar menu' });
  await menu.waitFor();
  return menu;
}

export async function calendarView(page, name) {
  const menu = await openCalendarMenu(page);
  await menu.getByRole('button', { name, exact: true }).click();
  await menu.waitFor({ state: 'hidden' });
}
