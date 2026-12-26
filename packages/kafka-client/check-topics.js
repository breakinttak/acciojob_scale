const { Kafka } = require('kafkajs');
const fs = require('fs');

if (!process.env.KAFKA_SASL_PASSWORD) {
  console.error('KAFKA_SASL_PASSWORD environment variable is not set');
  process.exit(1);
}

const client = new Kafka({
  clientId: 'blinkut-admin',
  brokers: ['kafka-17afc590-ashishk-faf0.g.aivencloud.com:16928'],
  ssl: {
    rejectUnauthorized: true,
    ca: [fs.readFileSync('../../ca-certificate.crt', 'utf8')]
  },
  sasl: {
    mechanism: 'scram-sha-256',
    username: 'avnadmin',
    password: process.env.KAFKA_SASL_PASSWORD
  }
});

const admin = client.admin();

(async () => {
  try {
    await admin.connect();
    console.log(' Connected to Kafka');
    
    const topics = await admin.listTopics();
    console.log('\nExisting topics:', topics);
    
    const requiredTopics = ['inventory', 'order', 'payment'];
    const missingTopics = requiredTopics.filter(t => !topics.includes(t));
    
    if (missingTopics.length > 0) {
      console.log('\n⚠ Missing topics:', missingTopics);
      console.log('These topics need to be created in Aiven console');
    } else {
      console.log('\n All required topics exist!');
    }
    
    await admin.disconnect();
  } catch (error) {
    console.error('Error:', error.message);
    process.exit(1);
  }
})();
