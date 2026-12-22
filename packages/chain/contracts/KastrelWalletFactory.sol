// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IPoolManager} from "./IPoolManager.sol";
import {KastrelWallet} from "./KastrelWallet.sol";

/**
 * @title KastrelWalletFactory
 * @notice Deploys one KastrelWallet per owner at an address known in advance (CREATE2, salted by
 * the owner). Each wallet is a full contract rather than a proxy: a proxy's delegatecall would not
 * fit in the 2300 gas a `transfer` forwards, and native HYPE sent that way would bounce.
 *
 * Itself deployed through the CREATE2 deployer, so the same factory and the same wallets can be put
 * at the same addresses on HyperEVM, where HYPE meant for Elysium may be sent by mistake.
 *
 * The guardian can pause every operator at once. It cannot touch an owner's funds or settings.
 */
contract KastrelWalletFactory {
    IPoolManager public immutable poolManager;
    IPoolManager public immutable launchPoolManager;
    address public guardian;
    bool public paused;
    mapping(address owner => address wallet) public walletOf;
    /// whose wallet is being created right now, zero otherwise
    address private transient _owner;

    event WalletCreated(address indexed owner, address indexed wallet);
    event PausedSet(bool paused);
    event GuardianSet(address indexed guardian);

    error NotGuardian();
    error ZeroAddress();
    error AlreadyCreated();

    constructor(IPoolManager poolManager_, IPoolManager launchPoolManager_, address guardian_) {
        if (address(poolManager_) == address(0) || address(launchPoolManager_) == address(0) || guardian_ == address(0)) revert ZeroAddress();
        poolManager = poolManager_;
        launchPoolManager = launchPoolManager_;
        guardian = guardian_;
        emit GuardianSet(guardian_);
    }

    /// Anyone may pay to create a wallet; whoever calls, `owner` alone controls it.
    function create(address owner) external returns (address wallet) {
        if (owner == address(0)) revert ZeroAddress();
        if (walletOf[owner] != address(0)) revert AlreadyCreated();
        _owner = owner;
        wallet = address(new KastrelWallet{salt: _salt(owner)}());
        _owner = address(0);
        walletOf[owner] = wallet;
        emit WalletCreated(owner, wallet);
    }

    /// Read by the wallet's constructor.
    function setup() external view returns (address, IPoolManager, IPoolManager) {
        return (_owner, poolManager, launchPoolManager);
    }

    function walletCodeHash() public pure returns (bytes32) {
        return keccak256(type(KastrelWallet).creationCode);
    }

    function predict(address owner) external view returns (address) {
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), _salt(owner), walletCodeHash())))));
    }

    function setPaused(bool paused_) external {
        if (msg.sender != guardian) revert NotGuardian();
        paused = paused_;
        emit PausedSet(paused_);
    }

    function setGuardian(address guardian_) external {
        if (msg.sender != guardian) revert NotGuardian();
        if (guardian_ == address(0)) revert ZeroAddress();
        guardian = guardian_;
        emit GuardianSet(guardian_);
    }

    function _salt(address owner) internal pure returns (bytes32) {
        return bytes32(uint256(uint160(owner)));
    }
}
