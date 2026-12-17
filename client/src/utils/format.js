const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];


export function formatDate(value) {
  if (!value) return '';
  const [year, month, day] = String(value).slice(0, 10).split('-');
  if (!year || !month || !day) return value;
  return `${MONTHS[Number(month) - 1]} ${day}, ${year}`;
}

export function money(value) {
  return Number(value ?? 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function statusBadgeClass(status) {
  switch (status) {
    case 'Pending':
    case 'Waiting for Confirmation':
      return 'bg-warning text-dark';
    case 'In Progress':
      return 'bg-primary';
    case 'Pending Completion':
      return 'bg-info text-dark';
    case 'Approved':
    case 'Completed':
      return 'bg-success';
    case 'Cancelled':
    case 'Declined':
    case 'Rejected':
      return 'bg-danger';
    default:
      return 'bg-secondary';
  }
}

export function peso(value) {
  return `₱${money(value)}`;
}
