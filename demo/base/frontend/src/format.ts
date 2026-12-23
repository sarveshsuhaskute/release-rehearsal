const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Shows a date from the API as "14 Mar 2027". */
export function showDate(value: string): string {
  const [year, month, day] = value.split('-');
  return `${Number(day)} ${MONTHS[Number(month) - 1]} ${year}`;
}

/** Turns the value of a date input (YYYY-MM-DD) into the format the API expects. */
export function toApiDate(value: string): string {
  return value;
}

const BOOKING_CHARGE = 50;

/** Consultation fee plus the fixed booking charge, in rupees. */
export function showTotal(fee: number): string {
  return `₹${fee + BOOKING_CHARGE}`;
}

export function showStatus(status: string): string {
  return status === 'cancelled' ? 'Cancelled' : 'Booked';
}
