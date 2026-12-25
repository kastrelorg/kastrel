// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {IUnlockCallback, PoolKey, SwapParams} from "../IPoolManager.sol";
import {KastrelWallet} from "../KastrelWallet.sol";

contract MockERC20 {
    mapping(address => uint256) public balanceOf;

    event Transfer(address indexed from, address indexed to, uint256 amount);

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
        emit Transfer(address(0), to, amount);
    }

    function transfer(address to, uint256 amount) public virtual returns (bool) {
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        emit Transfer(msg.sender, to, amount);
        return true;
    }
}

/**
 * Enough of v4's PoolManager to exercise the wallet: the unlock callback, deltas from the caller's
 * side that must all be zero when unlock returns, sync and settle for payment, take for proceeds.
 * Prices are a fixed rate; `skim` withholds a share of the output, like a bad fill.
 */
contract MockPoolManager {
    uint256 public rate = 1e18;
    uint256 public skim;
    uint256 public extra;
    address public locker;
    address public synced;
    uint256 public syncedBalance;
    mapping(address => int256) public delta;
    address[] internal touched;
    address internal leftSynced;
    uint256 internal donation;

    function setRate(uint256 r) external {
        rate = r;
    }

    function setSkim(uint256 s) external {
        skim = s;
    }

    /// a hook that charges more than the amount asked for
    function setExtra(uint256 e) external {
        extra = e;
    }

    /// a hook that leaves a token synced when it returns
    function setLeftSynced(address currency) external {
        leftSynced = currency;
    }

    /// a hook that sends the swapper ETH of its own
    function setDonation(uint256 amount) external {
        donation = amount;
    }

    function unlock(bytes calldata data) external returns (bytes memory result) {
        require(locker == address(0), "already unlocked");
        locker = msg.sender;
        result = IUnlockCallback(msg.sender).unlockCallback(data);
        for (uint256 i; i < touched.length; i++) require(delta[touched[i]] == 0, "currency not settled");
        delete touched;
        locker = address(0);
    }

    function swap(PoolKey memory key, SwapParams memory p, bytes calldata) external returns (int256) {
        require(msg.sender == locker, "not locker");
        require(p.amountSpecified < 0, "exact input only");
        uint256 amountIn = uint256(-p.amountSpecified);
        uint256 out = (amountIn * rate) / 1e18;
        out -= (out * skim) / 1e18;
        amountIn += extra;
        int128 a0 = p.zeroForOne ? -int128(int256(amountIn)) : int128(int256(out));
        int128 a1 = p.zeroForOne ? int128(int256(out)) : -int128(int256(amountIn));
        _account(key.currency0, a0);
        _account(key.currency1, a1);
        if (leftSynced != address(0)) _sync(leftSynced);
        if (donation != 0) new Gift{value: donation}(payable(msg.sender));
        return (int256(a0) << 128) | int256(uint256(uint128(a1)));
    }

    function sync(address currency) external {
        _sync(currency);
    }

    function _sync(address currency) internal {
        synced = currency;
        syncedBalance = currency == address(0) ? 0 : MockERC20(currency).balanceOf(address(this));
    }

    function settle() external payable returns (uint256 paid) {
        address c = synced;
        if (c == address(0)) {
            paid = msg.value;
        } else {
            require(msg.value == 0, "NonzeroNativeValue");
            paid = MockERC20(c).balanceOf(address(this)) - syncedBalance;
            synced = address(0);
        }
        _account(c, int128(int256(paid)));
    }

    function take(address currency, address to, uint256 amount) external {
        _account(currency, -int128(int256(amount)));
        if (currency == address(0)) {
            (bool sent,) = to.call{value: amount}("");
            require(sent, "native send failed");
        } else {
            MockERC20(currency).transfer(to, amount);
        }
    }

    // caller's side: what it owes is negative, paying it moves toward zero
    function _account(address currency, int128 amount) internal {
        if (amount == 0) return;
        if (delta[currency] == 0) touched.push(currency);
        delta[currency] += amount;
    }

    receive() external payable {}
}

/// ETH from an address that is neither the owner nor a pool manager.
contract Gift {
    constructor(address payable to) payable {
        (bool sent,) = to.call{value: msg.value}("");
        require(sent, "gift refused");
    }
}

/// The code an EIP-7702 owner may have: no ERC-1271 in it.
contract PlainAccount {
    receive() external payable {}
}

/// Sends native ETH the old way, with `transfer` and its 2300 gas.
contract StipendSender {
    function pay(address payable to) external payable {
        to.transfer(msg.value);
    }
}

/// A token that calls the wallet back in the middle of its own transfer.
contract EvilToken is MockERC20 {
    KastrelWallet internal target;
    PoolKey internal key;
    bool internal callback;
    bool public tried;
    bytes4 public why;

    function arm(KastrelWallet wallet, PoolKey calldata pool) external {
        target = wallet;
        key = pool;
    }

    /// goes for the pool manager's entrance instead of the front door
    function armCallback(KastrelWallet wallet, PoolKey calldata pool) external {
        target = wallet;
        key = pool;
        callback = true;
    }

    function transfer(address to, uint256 amount) public override returns (bool) {
        if (address(target) != address(0) && !tried) {
            tried = true;
            bytes memory data = callback
                ? abi.encodeCall(KastrelWallet.unlockCallback, (abi.encode(key, true, uint128(1 ether))))
                : abi.encodeCall(KastrelWallet.swap, (key, false, 1 ether, 1, block.timestamp));
            (bool done, bytes memory reason) = address(target).call(data);
            if (!done) why = bytes4(reason);
        }
        return super.transfer(to, amount);
    }
}

/// A multisig in miniature: valid when one named key signed.
contract ContractOwner {
    address internal immutable signer;

    constructor(address signer_) {
        signer = signer_;
    }

    function isValidSignature(bytes32 digest, bytes calldata sig) external view returns (bytes4) {
        address who = ecrecover(digest, uint8(sig[64]), bytes32(sig[0:32]), bytes32(sig[32:64]));
        return who == signer ? this.isValidSignature.selector : bytes4(0xffffffff);
    }
}
