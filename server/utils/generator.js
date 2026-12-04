/**
 * EyeCare Unique Code Generators
 * Generates human-friendly, standardized optical codes
 */

function generateCode(prefix) {
  const dateStr = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  const randomStr = Math.random().toString(36).substring(2, 6).toUpperCase();
  return `${prefix}-${dateStr}-${randomStr}`;
}

module.exports = {
  customerCode: () => generateCode('CUST'),
  appointmentCode: () => generateCode('APT'),
  examinationCode: () => generateCode('EXAM'),
  prescriptionCode: () => generateCode('RX'),
  orderCode: () => generateCode('ORD'),
};
