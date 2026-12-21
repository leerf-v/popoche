-- Catégorie par défaut renommée (D87) ; un nom choisi par l'utilisateur est gardé.
UPDATE `categories` SET `name` = 'Autre' WHERE `key` = 'a_classer' AND `name` = 'À classer';
