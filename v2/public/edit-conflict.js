// A concurrent edit to another field is safe. Editing the same field
// requires a review unless both planners arrived at the same value.
export function fieldConflict(row, field, value, original) {
  return (
    value !== row[field] && (!original || !Object.hasOwn(original, field) || original[field] !== row[field])
  );
}
