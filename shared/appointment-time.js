export function sameAppointmentHour(left, right) {
  const leftHour = /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(left)
    ? Number(left.slice(0, 2))
    : null;
  const rightHour = /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(right)
    ? Number(right.slice(0, 2))
    : null;

  if (leftHour !== null && rightHour !== null) return leftHour === rightHour;
  return left === right;
}
