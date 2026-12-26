import jwt from 'jsonwebtoken';

const JWT_SECRET = process.env.JWT_SECRET || 'dev_secret_change_in_production';
const userId = process.argv[2] || 'user123';
const expiresIn = process.argv[3] || '1h';

const token = jwt.sign(
  {
    userId,
    iat: Math.floor(Date.now() / 1000),
  },
  JWT_SECRET,
  { expiresIn }
);

console.log('JWT Token Generated');
console.log('==================');
console.log('');
console.log('User ID:', userId);
console.log('Expires In:', expiresIn);
console.log('Secret:', JWT_SECRET);
console.log('');
console.log('Token:');
console.log(token);
console.log('');
console.log('Usage:');
console.log(`curl -H "Authorization: Bearer ${token}" http://localhost:3000/api/cart/add`);
console.log('');

const decoded = jwt.decode(token);
console.log('Decoded Payload:');
console.log(JSON.stringify(decoded, null, 2));
