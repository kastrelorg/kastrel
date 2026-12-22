// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IPoolManager, PoolKey} from "../IPoolManager.sol";
import {IERC20Balance, KastrelWallet} from "../KastrelWallet.sol";
import {KastrelWalletFactory} from "../KastrelWalletFactory.sol";

/// The agent's side: a separate address, so the probe exercises the operator path and not the owner's.
contract ProbeAgent {
    function swap(KastrelWallet w, address manager, PoolKey calldata key, bool zeroForOne, uint128 amountIn) external returns (uint256) {
        return w.swap(manager, key, zeroForOne, amountIn, 1, block.timestamp);
    }

    function tryWithdraw(KastrelWallet w) external returns (bool ok) {
        (ok,) = address(w).call(abi.encodeCall(KastrelWallet.withdraw, (address(0), address(this), 1)));
    }
}

/**
 * Never deployed. scripts/simulate.ts sends its creation code through eth_call, so the whole life
 * of a wallet runs against the real chain's pools and nothing is kept: factory, wallet, deposit,
 * the agent buying and selling in one pool of each manager, and the owner taking everything out.
 */
contract MainnetProbe {
    struct Result {
        address wallet;
        uint256 bought0;
        uint256 back0;
        uint256 bought1;
        uint256 back1;
        uint256 withdrawn;
        bool predicted;
        bool agentWithdrew;
        bool pausedStops;
    }

    constructor(IPoolManager[2] memory managers, PoolKey[2] memory keys, uint128 amount) payable {
        Result memory r;
        KastrelWalletFactory factory = new KastrelWalletFactory(managers[0], managers[1], address(this));
        address expected = factory.predict(address(this));
        KastrelWallet w = KastrelWallet(payable(factory.create(address(this))));
        r.wallet = address(w);
        r.predicted = expected == address(w);
        (bool sent,) = address(w).call{value: uint256(amount) * 2}("");
        require(sent, "deposit failed");

        ProbeAgent agent = new ProbeAgent();
        w.setOperator(address(agent));
        w.setCap(address(0), amount * 2);
        for (uint256 i; i < 2; i++) {
            w.setPool(address(managers[i]), keys[i], true);
            w.setCap(keys[i].currency1, type(uint128).max);
            uint256 got = agent.swap(w, address(managers[i]), keys[i], true, amount);
            require(IERC20Balance(keys[i].currency1).balanceOf(address(w)) == got, "bought tokens are not in the wallet");
            uint256 back = agent.swap(w, address(managers[i]), keys[i], false, uint128(got));
            if (i == 0) (r.bought0, r.back0) = (got, back);
            else (r.bought1, r.back1) = (got, back);
        }
        r.agentWithdrew = agent.tryWithdraw(w);
        factory.setPaused(true);
        try agent.swap(w, address(managers[0]), keys[0], true, 1) {}
        catch (bytes memory why) {
            r.pausedStops = bytes4(why) == KastrelWallet.OperatorsPaused.selector;
        }
        r.withdrawn = address(w).balance;
        w.withdraw(address(0), address(0xCAFE), r.withdrawn);
        require(address(w).balance == 0 && address(0xCAFE).balance >= r.withdrawn, "withdrawal failed");

        bytes memory out = abi.encode(r);
        assembly {
            return(add(out, 0x20), mload(out))
        }
    }
}
