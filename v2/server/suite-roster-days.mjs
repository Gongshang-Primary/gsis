// Only a saved Roster timetable can establish a school day. A date on the
// absence calendar or SMC list alone cannot start automatic allocation.
export function configuredSchoolDay(day) {
  return day?.schoolDay !== false && !!day?.lessons?.some((lesson) => !lesson.suspended);
}
