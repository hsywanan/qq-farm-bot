const test = require('node:test');
const assert = require('node:assert/strict');
const { gameassistChannel } = require('../dist/services/wx-login/channels/gameassist');
const { refreshWxCredentials } = require('../dist/services/wx-login/credentials');

test('rotated gameassist tokens are persisted before a later login buffer failure', async () => {
    const original = gameassistChannel.refresh;
    const credential = { provider:'gameassist', openid:'test-openid', accessToken:'old-access', refreshToken:'old-refresh' };
    let persisted;
    gameassistChannel.refresh = async (value, context) => {
        await context.onRotated({...value,accessToken:'new-access',refreshToken:'new-refresh'});
        throw new Error('test buffer unavailable');
    };
    try {
        await assert.rejects(refreshWxCredentials({...credential,gameassist:credential}, value => { persisted=value; }), /test buffer unavailable/);
        assert.equal(persisted.accessToken,'new-access');
        assert.equal(persisted.gameassist.refreshToken,'new-refresh');
        assert.equal(persisted.openid,'test-openid');
    } finally {
        gameassistChannel.refresh = original;
    }
});
