import http from 'k6/http';
import { check } from 'k6';
import { SharedArray } from 'k6/data';

export const options = {
  vus: 100,          // 100 виртуальных пользователей
  duration: '30s',
};

const codes = new SharedArray('codes', () => JSON.parse(open('./codes.json')));

export default function () {
  const code = codes[Math.floor(Math.random() * codes.length)];
  const res = http.get(`http://localhost:3000/${code}`, { redirects: 0 });
  check(res, { 'status is 302': (r) => r.status === 302 });
}
