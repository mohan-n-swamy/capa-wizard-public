import { pool } from './pool';

const LEADERS = [
  { name: 'Revenue Quality Lead', email: 'quality.lead@ops.example.org', department: 'Consumer Operations', title: 'Head of Consumer Operations', role: 'OWNER' },
  { name: 'Retail Operations Lead', email: 'retail.lead@ops.example.org', department: 'Retail & Clinic Network', title: 'Head of Retail Network', role: 'OWNER' },
  { name: 'Partnerships Lead', email: 'partner.lead@ops.example.org', department: 'Channel Partnerships', title: 'Head of Partnerships', role: 'OWNER' },
  { name: 'Product & Design Lead', email: 'product.lead@ops.example.org', department: 'Product & Engineering', title: 'Head of Product', role: 'OWNER' },
  { name: 'Finance & Procurement Lead', email: 'finance.lead@ops.example.org', department: 'Finance & Procurement', title: 'Head of Finance', role: 'OWNER' },
  { name: 'People Operations Lead', email: 'people.lead@ops.example.org', department: 'People Operations', title: 'Head of People', role: 'OWNER' },
  { name: 'Field Operations Director', email: 'ops.director@ops.example.org', department: 'Field Operations', title: 'Director of Field Operations', role: 'OWNER' },
  { name: 'Platform Administrator', email: 'operator@ops.example.org', department: 'Operations Quality', title: 'VP Operations Quality', role: 'ADMIN' },
  { name: 'Executive Bar Raiser', email: 'bar.raiser@ops.example.org', department: 'Executive Leadership', title: 'Executive Sponsor', role: 'BAR_RAISER' },
];

async function seed() {
  console.log('Seeding leaders directory...');
  for (const leader of LEADERS) {
    await pool.query(
      `INSERT INTO users (name, email, department, title, role)
       VALUES ($1, $2, $3, $4, $5::user_role)
       ON CONFLICT (email) DO UPDATE SET name=$1, department=$3, title=$4, role=$5::user_role`,
      [leader.name, leader.email, leader.department, leader.title, leader.role]
    );
  }
  console.log(`Seeded ${LEADERS.length} leaders.`);
}

if (require.main === module) {
  seed().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });
}
