// The receipt for each counter expires in the same window as that counter.
export const RESERVE_EMAIL_SCRIPT = `
local size = #KEYS / 2
for i = 1, size do
  if redis.call('EXISTS', KEYS[i + size]) == 1 then
    return {0, 0, 0}
  end
end
for i = 1, size do
  local count = tonumber(redis.call('GET', KEYS[i]) or '0')
  local limit = tonumber(ARGV[i * 2 - 1])
  if count >= limit then
    local ttl = redis.call('PTTL', KEYS[i])
    return {i, count, ttl > 0 and ttl or tonumber(ARGV[i * 2])}
  end
end
for i = 1, size do
  redis.call('INCR', KEYS[i])
  local ttl = redis.call('PTTL', KEYS[i])
  if ttl < 0 then
    ttl = tonumber(ARGV[i * 2])
    redis.call('PEXPIRE', KEYS[i], ttl)
  end
  if ttl > 0 then
    redis.call('SET', KEYS[i + size], '1', 'PX', ttl)
  end
end
return {0, 0, 0}
`;

export const REFUND_EMAIL_SCRIPT = `
local size = #KEYS / 2
for i = 1, tonumber(ARGV[1]) do
  if redis.call('DEL', KEYS[i + size]) == 1 then
    local count = tonumber(redis.call('GET', KEYS[i]) or '0')
    if count > 0 then
      redis.call('DECR', KEYS[i])
    end
  end
end
return 1
`;
